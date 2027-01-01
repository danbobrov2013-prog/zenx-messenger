import { createClient } from '@supabase/supabase-js';
import webpush from 'web-push';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function respond(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return respond(405, { error: 'Method not allowed' });

  const authorization = request.headers.get('Authorization') ?? '';
  const accessToken = authorization.replace(/^Bearer\s+/i, '').trim();
  if (!accessToken) return respond(401, { error: 'Authentication required' });

  let input: { conversationId?: unknown; messageId?: unknown };
  try {
    input = await request.json();
  } catch {
    return respond(400, { error: 'Invalid JSON body' });
  }

  const conversationId = typeof input.conversationId === 'string' ? input.conversationId : '';
  const messageId = input.messageId;
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(conversationId) ||
    typeof messageId !== 'number' ||
    !Number.isSafeInteger(messageId) ||
    messageId <= 0
  ) {
    return respond(400, { error: 'Invalid conversation or message identifier' });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY');
  const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY');
  const vapidSubject = Deno.env.get('VAPID_SUBJECT');

  if (!supabaseUrl || !serviceRoleKey) {
    console.error('Supabase server credentials are unavailable.');
    return respond(503, { error: 'Push service is not configured' });
  }
  if (!vapidPublicKey || !vapidPrivateKey || !vapidSubject) {
    return respond(503, { error: 'VAPID secrets are not configured in Supabase' });
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: authData, error: authError } = await admin.auth.getUser(accessToken);
  if (authError || !authData.user) return respond(401, { error: 'Invalid session' });
  const senderId = authData.user.id;

  try {
    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  } catch (error) {
    console.error('Invalid VAPID configuration:', error);
    return respond(503, { error: 'VAPID configuration is invalid' });
  }

  const { data: message, error: messageError } = await admin
    .from('messages')
    .select('id, conversation_id, sender_id')
    .eq('id', messageId)
    .eq('conversation_id', conversationId)
    .eq('sender_id', senderId)
    .maybeSingle();

  if (messageError) {
    console.error('Message validation failed:', messageError);
    return respond(500, { error: 'Could not validate message' });
  }
  if (!message) return respond(404, { error: 'Message not found or not owned by sender' });

  const { data: members, error: membersError } = await admin
    .from('conversation_members')
    .select('user_id')
    .eq('conversation_id', conversationId);

  if (membersError) {
    console.error('Conversation membership lookup failed:', membersError);
    return respond(500, { error: 'Could not load conversation members' });
  }

  const memberIds = (members ?? []).map(row => row.user_id as string);
  if (!memberIds.includes(senderId)) return respond(403, { error: 'Sender is not a conversation member' });
  const recipientIds = [...new Set(memberIds.filter(id => id !== senderId))];
  if (!recipientIds.length) return respond(200, { ok: true, delivered: 0, failed: 0, staleRemoved: 0 });

  const [
    { data: subscriptions, error: subscriptionsError },
    { data: senderProfile },
  ] = await Promise.all([
    admin.from('push_subscriptions')
      .select('id, user_id, endpoint, p256dh, auth')
      .in('user_id', recipientIds),
    admin.from('profiles').select('display_name').eq('id', senderId).maybeSingle(),
  ]);

  if (subscriptionsError) {
    console.error('Push subscription lookup failed:', subscriptionsError);
    return respond(500, { error: 'Could not load push subscriptions' });
  }
  if (!subscriptions?.length) return respond(200, { ok: true, delivered: 0, failed: 0, staleRemoved: 0 });

  const payload = JSON.stringify({
    title: typeof senderProfile?.display_name === 'string' && senderProfile.display_name.trim()
      ? senderProfile.display_name.trim().slice(0, 80)
      : 'Новое сообщение в ZENX',
    body: 'Тебе пришло новое сообщение.',
    conversationId,
  });

  let delivered = 0;
  let failed = 0;
  let staleRemoved = 0;

  for (const row of subscriptions) {
    const { error: claimError } = await admin
      .from('push_notification_deliveries')
      .insert({ message_id: messageId, subscription_id: row.id });

    if (claimError?.code === '23505') continue;
    if (claimError) {
      console.error('Push de-duplication claim failed:', claimError);
      failed++;
      continue;
    }

    try {
      await webpush.sendNotification({
        endpoint: row.endpoint,
        keys: { p256dh: row.p256dh, auth: row.auth },
      }, payload, { TTL: 3600, urgency: 'normal' });
      delivered++;
    } catch (error) {
      const statusCode = typeof error === 'object' && error !== null && 'statusCode' in error
        ? Number((error as { statusCode?: unknown }).statusCode)
        : 0;

      if (statusCode === 404 || statusCode === 410) {
        const { error: deleteError } = await admin
          .from('push_subscriptions')
          .delete()
          .eq('id', row.id);
        if (deleteError) console.error('Stale Push subscription cleanup failed:', deleteError);
        else staleRemoved++;
        continue;
      }

      await admin.from('push_notification_deliveries')
        .delete()
        .eq('message_id', messageId)
        .eq('subscription_id', row.id);
      console.error('Push delivery failed with status:', statusCode || 'unknown');
      failed++;
    }
  }

  return respond(200, { ok: true, delivered, failed, staleRemoved });
});
