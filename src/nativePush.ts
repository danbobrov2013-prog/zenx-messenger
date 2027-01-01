import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import type { SupabaseClient } from '@supabase/supabase-js';

const FCM_ENABLED = import.meta.env.VITE_FCM_ENABLED === 'true';
const TOKEN_STORAGE_KEY = 'zenx-fcm-token';

type RegistrationListener = { remove: () => Promise<void> };
let registrationListener: RegistrationListener | null = null;
let registrationErrorListener: RegistrationListener | null = null;

export function isNativeAndroidPlatform(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function isNativePushBuildConfigured(): boolean {
  return FCM_ENABLED;
}

function getDeviceLabel(): string {
  const userAgent = navigator.userAgent;
  const model = userAgent.match(/;\s*([^;)]+)\s+Build\//i)?.[1]?.trim();
  return (model ? \`Android · \${model}\` : 'Android device').slice(0, 120);
}

async function saveToken(
  client: SupabaseClient,
  userId: string,
  token: string,
): Promise<void> {
  if (!token || token.length < 64 || token.length > 4096) {
    throw new Error('Firebase вернул токен устройства неверного формата.');
  }

  const { error } = await client.from('device_push_tokens').upsert({
    user_id: userId,
    token,
    platform: 'android',
    device_name: getDeviceLabel(),
    updated_at: new Date().toISOString(),
  }, { onConflict: 'token' });

  if (error) throw error;
  localStorage.setItem(TOKEN_STORAGE_KEY, token);
}

async function removeRegistrationListeners(): Promise<void> {
  const listeners = [registrationListener, registrationErrorListener];
  registrationListener = null;
  registrationErrorListener = null;
  await Promise.all(listeners.filter(Boolean).map(async listener => {
    try { await listener!.remove(); } catch { /* Listener may already be removed by the native bridge. */ }
  }));
}

export async function registerNativePush(
  client: SupabaseClient,
  userId: string,
  requestPermission = true,
): Promise<string> {
  if (!isNativeAndroidPlatform()) {
    throw new Error('Нативные FCM-уведомления доступны только в Android-приложении.');
  }
  if (!FCM_ENABLED) {
    throw new Error('FCM ещё не настроен для сборки. Добавь FIREBASE_GOOGLE_SERVICES_JSON_BASE64 в GitHub Secrets и пересобери APK.');
  }

  const currentPermission = await PushNotifications.checkPermissions();
  let receivePermission = currentPermission.receive;
  if (receivePermission !== 'granted' && requestPermission) {
    receivePermission = (await PushNotifications.requestPermissions()).receive;
  }
  if (receivePermission !== 'granted') {
    throw new Error('Разреши уведомления ZENX в Android, затем повтори регистрацию.');
  }

  await PushNotifications.createChannel({
    id: 'messages',
    name: 'Сообщения',
    description: 'Новые сообщения и уведомления ZENX',
    importance: 5,
    visibility: 1,
    vibration: true,
  });

  await removeRegistrationListeners();

  let resolveToken!: (token: string) => void;
  let rejectToken!: (error: Error) => void;
  let settled = false;
  const tokenPromise = new Promise<string>((resolve, reject) => {
    resolveToken = resolve;
    rejectToken = reject;
  });

  registrationListener = await PushNotifications.addListener('registration', event => {
    void saveToken(client, userId, event.value).then(() => {
      if (settled) return;
      settled = true;
      resolveToken(event.value);
    }).catch(error => {
      if (settled) return;
      settled = true;
      rejectToken(error instanceof Error ? error : new Error('Не удалось сохранить FCM-токен.'));
    });
  });

  registrationErrorListener = await PushNotifications.addListener('registrationError', event => {
    if (settled) return;
    settled = true;
    rejectToken(new Error(event.error || 'Firebase не смог зарегистрировать устройство.'));
  });

  try {
    await PushNotifications.register();
    const token = await Promise.race([
      tokenPromise,
      new Promise<string>((_, reject) => {
        window.setTimeout(() => {
          if (settled) return;
          settled = true;
          reject(new Error('Firebase не вернул FCM-токен. Проверь google-services.json и подключение.'));
        }, 20000);
      }),
    ]);
    return token;
  } catch (error) {
    if (!settled) settled = true;
    await removeRegistrationListeners();
    throw error;
  }
}

export async function unregisterNativePush(
  client: SupabaseClient,
  userId: string,
): Promise<void> {
  if (!isNativeAndroidPlatform()) return;

  const token = localStorage.getItem(TOKEN_STORAGE_KEY);
  if (token) {
    const { error } = await client.from('device_push_tokens')
      .delete()
      .eq('user_id', userId)
      .eq('token', token);
    if (error) throw error;
  }

  await PushNotifications.unregister();
  await removeRegistrationListeners();
  localStorage.removeItem(TOKEN_STORAGE_KEY);
}

export async function addNativePushActionListener(
  onConversationOpened: (conversationId: string) => void,
): Promise<RegistrationListener | null> {
  if (!isNativeAndroidPlatform()) return null;
  return PushNotifications.addListener('pushNotificationActionPerformed', event => {
    const conversationId = event.notification.data?.conversationId;
    if (typeof conversationId === 'string' && conversationId.length <= 128) {
      onConversationOpened(conversationId);
    }
  });
}
