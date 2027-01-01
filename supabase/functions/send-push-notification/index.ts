import { createClient } from '@supabase/supabase-js';
import webpush from 'web-push';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

let cachedGoogleAccessToken = '';
let cachedGoogleAccessTokenExpiresAt = 0;

function respond(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function base64UrlEncode(value: string | Uint8Array): string {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodePrivateKey(pem: string): Uint8Array {
  const normalized = pem.replace(/\\n/g, '\n');
  const base64 = normalized
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(base64);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

async function getFcmAccessToken(clientEmail: string, privateKeyPem: string): Promise<string> {
  if (cachedGoogleAccessToken && Date.now() < cachedGoogleAccessTokenExpiresAt) {
    return cachedGoogleAccessToken;
  }

  const now = Math.floor(Date.now() / 1000);
  const jwtHeader = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const jwtClaims = base64UrlEncode(JSON.stringify({
    iss: clientEmail,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const signingInput = jwtHeader + '.' + jwtClaims;
  const keyBytes = decodePrivateKey(privateKeyPem);
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    keyBytes.buffer as ArrayBuffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(signingInput),
  );
  const assertion = signingInput + '.' + base64UrlEncode(new Uint8Array(signature));
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  const tokenBody = await tokenResponse.json().catch(() => ({}));
  if (!tokenResponse.ok || typeof tokenBody.access_token !== 'string') {
    throw new Error('Google OAuth token request failed with status ' + tokenResponse.status);
  }

  cachedGoogleAccessToken = tokenBody.access_token;
  cachedGoogleAccessTokenExpiresAt = Date.now() + Math.max(60, Number(tokenBody.expires_in ?? 3600) - 60) * 1000;
  return cachedGoogleAccessToken;
}

async function sendFcmNotification(
  projectId: string,
  accessToken: string,
  registrationToken: string,
  title: string,
  conversationId: string,
  messageId: number,
): Promise<{ ok: boolean; unregistered: boolean; status: number }> {
  const response = await fetch(
    'https://fcm.googleapis.com/v1/projects/' + encodeURIComponent(projectId) + '/messages:send',
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + accessToken,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({
        message: {
          token: registrationToken,
          notification: {
            title,
            body: 'Тебе пришло новое сообщение.',
          },
          data: {
            conversationId,
            messageId: String(messageId),
          },
          android: {
            priority: 'HIGH',
            notification: {
              channel_id: 'messages',
            },
          },
        },
      }),
    },
  );
  if (response.ok) {
    await response.json().catch(() => ({}));
    return { ok: true, unregistered: false, status: response.status };
  }

  const errorBody = await response.json().catch(() => ({}));
  const details = Array.isArray(errorBody?.error?.details) ? errorBody.error.details : [];
  const fcmError = details.find((item: Record<string, unknown>) =>
    String(item['@type'] ?? '').endsWith('.FcmError')
  );
  return {
    ok: false,
    unregistered: fcmError?.errorCode === 'UNREGISTERED',
    status: response.status,
  };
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
  if (!supabaseUrl || !serviceRoleKey) {
    console.error('Supabase server credentials are unavailable.');
    return respond(503, { error: 'Push service is not configured' });
  }

  const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY');
  const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY');
  const vapidSubject = Deno.env.get('VAPID_SUBJECT');
  let webPushEnabled = Boolean(vapidPublicKey && vapidPrivateKey && vapidSubject);
  if (webPushEnabled) {
    try {
      webpush.setVapidDetails(vapidSubject!, vapidPublicKey!, vapidPrivateKey!);
    } catch (error) {
      console.error('VAPID configuration is invalid:', error);
      webPushEnabled = false;
    }
  }

  const fcmProjectId = Deno.env.get('FCM_PROJECT_ID');
  const fcmClientEmail = Deno.env.get('FCM_CLIENT_EMAIL');
  const fcmPrivateKey = Deno.env.get('FCM_PRIVATE_KEY');
  const fcmEnabled = Boolean(fcmProjectId && fcmClientEmail && fcmPrivateKey);
  if (!webPushEnabled && !fcmEnabled) {
    return respond(503, { error: 'No push provider is configured. Add VAPID or Firebase FCM secrets.' });
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: authData, error: authError } = await admin.auth.getUser(accessToken);
  if (authError || !authData.user) return respond(401, { error: 'Invalid session' });
  const senderId = authData.user.id;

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
  if (!recipientIds.length) return respond(200, {
    ok: true, webDelivered: 0, fcmDelivered: 0, failed: 0, staleRemoved: 0,
  });

  const [
    { data: subscriptions, error: subscriptionsError },
    { data: devices, error: devicesError },
    { data: senderProfile },
  ] = await Promise.all([
    webPushEnabled
      ? admin.from('push_subscriptions')
          .select('id, user_id, endpoint, p256dh, auth')
          .in('user_id', recipientIds)
      : Promise.resolve({ data: [], error: null }),
    fcmEnabled
      ? admin.from('device_push_tokens')
          .select('id, user_id, token')
          .in('user_id', recipientIds)
      : Promise.resolve({ data: [], error: null }),
    admin.from('profiles').select('display_name').eq('id', senderId).maybeSingle(),
  ]);

  if (subscriptionsError || devicesError) {
    console.error('Push recipient lookup failed:', subscriptionsError ?? devicesError);
    return respond(500, { error: 'Could not load push recipient devices' });
  }

  const senderName = typeof senderProfile?.display_name === 'string' && senderProfile.display_name.trim()
    ? senderProfile.display_name.trim().slice(0, 80)
    : 'ZENX';
  const notificationTitle = senderName + ' · ZENX';
  let webDelivered = 0;
  let fcmDelivered = 0;
  let failed = 0;
  let staleRemoved = 0;

  for (const row of subscriptions ?? []) {
    const { error: claimError } = await admin
      .from('push_notification_deliveries')
      .insert({ message_id: messageId, subscription_id: row.id });

    if (claimError?.code === '23505') continue;
    if (claimError) {
      console.error('Web Push de-duplication claim failed:', claimError);
      failed++;
      continue;
    }

    try {
      await webpush.sendNotification({
        endpoint: row.endpoint,
        keys: { p256dh: row.p256dh, auth: row.auth },
      }, JSON.stringify({
        title: notificationTitle,
        body: 'Тебе пришло новое сообщение.',
        conversationId,
      }), { TTL: 3600, urgency: 'normal' });
      webDelivered++;
    } catch (error) {
      const statusCode = typeof error === 'object' && error !== null && 'statusCode' in error
        ? Number((error as { statusCode?: unknown }).statusCode)
        : 0;

      if (statusCode === 404 || statusCode === 410) {
        const { error: deleteError } = await admin
          .from('push_subscriptions')
          .delete()
          .eq('id', row.id);
        if (deleteError) console.error('Stale Web Push cleanup failed:', deleteError);
        else staleRemoved++;
        continue;
      }

      await admin.from('push_notification_deliveries')
        .delete()
        .eq('message_id', messageId)
        .eq('subscription_id', row.id);
      console.error('Web Push delivery failed with status:', statusCode || 'unknown');
      failed++;
    }
  }

  let googleAccessToken: string | null = null;
  if (fcmEnabled && (devices ?? []).length) {
    try {
      googleAccessToken = await getFcmAccessToken(fcmClientEmail!, fcmPrivateKey!);
    } catch (error) {
      console.error('Could not obtain Google FCM access token:', error);
      failed += (devices ?? []).length;
    }
  }

  if (googleAccessToken && fcmProjectId) {
    for (const device of devices ?? []) {
      const { error: claimError } = await admin
        .from('push_device_deliveries')
        .insert({ message_id: messageId, device_token_id: device.id });

      if (claimError?.code === '23505') continue;
      if (claimError) {
        console.error('FCM de-duplication claim failed:', claimError);
        failed++;
        continue;
      }

      try {
        const result = await sendFcmNotification(
          fcmProjectId,
          googleAccessToken,
          device.token,
          notificationTitle,
          conversationId,
          messageId,
        );
        if (result.ok) {
          fcmDelivered++;
        } else if (result.unregistered) {
          const { error: deleteError } = await admin
            .from('device_push_tokens')
            .delete()
            .eq('id', device.id);
          if (deleteError) console.error('Stale FCM token cleanup failed:', deleteError);
          else staleRemoved++;
        } else {
          await admin.from('push_device_deliveries')
            .delete()
            .eq('message_id', messageId)
            .eq('device_token_id', device.id);
          console.error('FCM delivery failed with status:', result.status);
          failed++;
        }
      } catch (error) {
        await admin.from('push_device_deliveries')
          .delete()
          .eq('message_id', messageId)
          .eq('device_token_id', device.id);
        console.error('FCM request failed:', error);
        failed++;
      }
    }
  }

  return respond(200, { ok: true, webDelivered, fcmDelivered, failed, staleRemoved });
});
