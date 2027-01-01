import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Search, Plus, Send, LogOut, Users, MessageCircle, Settings, ArrowLeft, ShieldCheck, LoaderCircle, Eye, EyeOff, Mail, LockKeyhole, UserRound, ArrowRight, Palette, UserCircle, Moon, Sun, Sparkles, Check, Bell, Lock, ChevronRight, Gift, Pencil, Trash2, X, Paperclip, Mic, Video, Phone, PhoneOff, StopCircle, Camera, MicOff, VideoOff, Bookmark, BookmarkCheck, BookmarkX, Pin, PinOff, Archive, ArchiveRestore, SlidersHorizontal, Info, Reply, SmilePlus, Copy, Forward, RotateCcw, Pause, Play, Volume2, VolumeX, Zap, Smartphone } from 'lucide-react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from './supabase';
import { MediaMessage, MEDIA_PREFIX, parseMediaBody } from './MediaMessage';
import { useWebRTCCall } from './useWebRTCCall';
import { addNativePushActionListener, isNativeAndroidPlatform, isNativePushBuildConfigured, registerNativePush, unregisterNativePush } from './nativePush';

type Profile = { id: string; username: string; display_name: string; avatar_url: string | null; bio: string | null };
type Message = { id: number; conversation_id: string; sender_id: string; body: string; created_at: string; reply_to_message_id?: number | null; forwarded_from_name?: string | null };
type MessageReaction = { id: number; message_id: number; conversation_id: string; user_id: string; emoji: string };
type MessageRead = { message_id: number; user_id: string; read_at: string };
type PinnedMessage = { conversation_id: string; message_id: number; pinned_by: string; pinned_at: string; message?: Message | null };
const REACTION_CHOICES = ['👍','❤️','😂','😮','😢','🔥','👏','🎉','🥰','😍','😘','🤔','🙏','💯','😎','🥳','🤩','🙌','🫶','🤝','😡','😴','😭','🤣'];
const CHAT_EMOJIS = ['😀','😃','😄','😁','😆','🥹','😂','🤣','😊','😍','🥰','😘','😎','🤔','🙄','😴','😭','😡','🥳','🤩','😮','👍','👎','👏','🙌','🙏','🤝','🫶','❤️','🧡','💛','💚','💙','💜','🖤','🤍','🔥','✨','🎉','💯','🚀','🌷','☕','❄️','🤗'];
type SavedMessage = { id: string; message_id: number; created_at: string; message: Message };
type PrivateNote = { id: string; user_id: string; body: string; created_at: string; updated_at: string };
type Chat = { id: string; kind: string; title: string | null; created_at: string; members: Profile[]; memberRoles?: Record<string, 'owner' | 'admin' | 'member'>; messages: Message[] };
type ChatFolder = { id: string; name: string; color: string };
type RecentCall = { id: string; conversation_id: string; contact_name: string; created_at: string; direction: 'incoming' | 'outgoing'; video: boolean };
type GiftItem = { code: string; title: string; emoji: string; price: number };
type GiftRarityKey = 'common' | 'rare' | 'epic' | 'legendary';
const getGiftRarity = (item: GiftItem): {key: GiftRarityKey; label: string; rank: number} => item.price <= 10 ? {key:'common',label:'ОБЫЧНЫЙ',rank:1} : item.price <= 20 ? {key:'rare',label:'РЕДКИЙ',rank:2} : item.price <= 35 ? {key:'epic',label:'ЭПИЧЕСКИЙ',rank:3} : {key:'legendary',label:'ЛЕГЕНДАРНЫЙ',rank:4};
type GiftInventoryItem = { gift_code: string; quantity: number };
type PushDevice = { id: string; platform: 'android'; device_name: string; token: string; created_at: string; updated_at: string };
type GiftMessagePayload = { gift_code: string; gift_title: string; note?: string | null; gift_id?: string };
const parseGiftMessage = (body: string): GiftMessagePayload | null => {
  if (!body.startsWith('ZENX_GIFT:')) return null;
  try {
    const value = JSON.parse(body.slice('ZENX_GIFT:'.length));
    if (typeof value.gift_code !== 'string' || typeof value.gift_title !== 'string') return null;
    return value as GiftMessagePayload;
  } catch { return null; }
};
const VAPID_PUBLIC_KEY = (import.meta.env.VITE_VAPID_PUBLIC_KEY ?? '').trim();

function decodeVapidPublicKey(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
  const binary = window.atob(padded);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

function encodePushKey(value: ArrayBuffer): string {
  const bytes = new Uint8Array(value);
  const binary = String.fromCharCode(...bytes);
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function persistPushSubscription(
  client: SupabaseClient,
  userId: string,
  subscription: PushSubscription,
): Promise<void> {
  const p256dh = subscription.getKey('p256dh');
  const auth = subscription.getKey('auth');
  if (!p256dh || !auth || !subscription.endpoint) {
    throw new Error('Браузер вернул неполную Push-подписку. Попробуй ещё раз.');
  }
  const { error } = await client.from('push_subscriptions').upsert({
    user_id: userId,
    endpoint: subscription.endpoint,
    p256dh: encodePushKey(p256dh),
    auth: encodePushKey(auth),
    user_agent: navigator.userAgent.slice(0, 512),
  }, { onConflict: 'endpoint' });
  if (error) throw error;
}
const CHAT_MESSAGE_PAGE_SIZE = 60;
const giftFallback: GiftItem[] = [{code:'spark',title:'Іскра',emoji:'✨',price:5},{code:'heart',title:'Серце',emoji:'💜',price:10},{code:'flower',title:'Квітка',emoji:'🌷',price:15},{code:'star',title:'Зірка',emoji:'⭐',price:20},{code:'rocket',title:'Ракета',emoji:'🚀',price:35},{code:'crown',title:'Корона',emoji:'👑',price:50}];


const LazyGift3D = lazy(() => import('./Gift3D'));

function GiftVisual({ item, reducedMotion }: { item: { code: string; title: string }; reducedMotion: boolean }) {
  return <Suspense fallback={<div className="gift-3d-loading" aria-hidden="true">✧</div>}><LazyGift3D item={item} reducedMotion={reducedMotion}/></Suspense>;
}

const playUiSound = (kind: 'message' | 'gift' = 'message') => {
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return;
    const context = new AudioContextClass();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = kind === 'gift' ? 880 : 620;
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.055, context.currentTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.16);
    oscillator.connect(gain); gain.connect(context.destination);
    oscillator.start(); oscillator.stop(context.currentTime + 0.17);
    oscillator.onended = () => { void context.close(); };
  } catch { /* Audio is optional and may be blocked by the browser. */ }
};

const initials = (name: string) => name.trim().slice(0, 1).toUpperCase() || 'Z';
const timeLabel = (value?: string) => value ? new Date(value).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' }) : '';

function authErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? '');
  const normalized = message.toLowerCase();

  if (normalized.includes('invalid login credentials')) {
    return 'Невірна пошта або пароль. Перевір дані або скористайся «Забув пароль?».';
  }
  if (normalized.includes('email not confirmed')) {
    return 'Підтверди адресу електронної пошти за посиланням у листі.';
  }
  if (normalized.includes('email link is invalid') || normalized.includes('otp_expired') || normalized.includes('token has expired')) {
    return 'Посилання недійсне або вже прострочене. Повернися до екрана підтвердження та надішли новий лист.';
  }
  if (normalized.includes('user already registered') || normalized.includes('already been registered')) {
    return 'Акаунт із цією поштою вже існує. Спробуй увійти або відновити пароль.';
  }
  if (normalized.includes('already confirmed')) {
    return 'Ця адреса вже підтверджена. Повернися до входу.';
  }
  if (normalized.includes('rate limit') || normalized.includes('too many requests') || normalized.includes('too many attempts')) {
    return 'Забагато спроб за короткий час. Зачекай трохи та повтори.';
  }
  if (normalized.includes('failed to fetch') || normalized.includes('network') || normalized.includes('fetch failed')) {
    return 'Немає зв’язку із сервером. Перевір інтернет і спробуй ще раз.';
  }
  return message || 'Не вдалося виконати запит. Спробуй ще раз.';
}

function UserAvatar({ name, avatarUrl, className }: { name: string; avatarUrl?: string | null; className: string }) {
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => setImageFailed(false), [avatarUrl]);
  return <div className={className} aria-label={name} title={name}>
    {avatarUrl && !imageFailed ? <img src={avatarUrl} alt={name} loading="lazy" decoding="async" onError={() => setImageFailed(true)}/> : initials(name)}
  </div>;
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [confirmationPending, setConfirmationPending] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [chats, setChats] = useState<Chat[]>([]);
  const [historyHasMore, setHistoryHasMore] = useState<Record<string, boolean>>({});
  const [historyBusyId, setHistoryBusyId] = useState<string | null>(null);
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const historyScrollRestoreRef = useRef<{ chatId: string; scrollHeight: number; scrollTop: number } | null>(null);
  const [realtimeStatus, setRealtimeStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const [savedMessages, setSavedMessages] = useState<SavedMessage[]>([]);
  const [privateNotes, setPrivateNotes] = useState<PrivateNote[]>([]);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteBusy, setNoteBusy] = useState(false);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [favoriteBusyId, setFavoriteBusyId] = useState<number | null>(null);
  const [jumpMessageId, setJumpMessageId] = useState<number | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [contactsQuery, setContactsQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Message[]>([]);
  const [searchActive, setSearchActive] = useState(false);
  const [searchBusy, setSearchBusy] = useState(false);
  const searchRequestIdRef = useRef(0);
  const [draft, setDraft] = useState('');
  const [replyTarget, setReplyTarget] = useState<Message | null>(null);
  const [messageReactions, setMessageReactions] = useState<MessageReaction[]>([]);
  const [messageReads, setMessageReads] = useState<MessageRead[]>([]);
  const [pinnedMessages, setPinnedMessages] = useState<PinnedMessage[]>([]);
  const [pinBusyMessageId, setPinBusyMessageId] = useState<number | null>(null);
  const [chatSearchOpen, setChatSearchOpen] = useState(false);
  const [chatSearchQuery, setChatSearchQuery] = useState('');
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});
  const unreadRefreshRequestRef = useRef(0);
  const [reactionPickerFor, setReactionPickerFor] = useState<number | null>(null);
  const [reactionBusyKey, setReactionBusyKey] = useState<string | null>(null);
  const [peerOnline, setPeerOnline] = useState(false);
  const [peerTyping, setPeerTyping] = useState(false);
  const [shareTypingStatus, setShareTypingStatus] = useState(() => localStorage.getItem('zenx-share-typing') !== 'off');
  const typingTimeoutRef = useRef<number | null>(null);
  const peerTypingTimeoutRef = useRef<number | null>(null);
  const typingChannelRef = useRef<any>(null);
  const [people, setPeople] = useState<Profile[]>([]);
  const [showPeople, setShowPeople] = useState(false);
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [groupTitle, setGroupTitle] = useState('');
  const [groupMemberIds, setGroupMemberIds] = useState<string[]>([]);
  const [groupBusy, setGroupBusy] = useState(false);
  const [showGroupManagement, setShowGroupManagement] = useState(false);
  const [groupTitleDraft, setGroupTitleDraft] = useState('');
  const [groupInviteIds, setGroupInviteIds] = useState<string[]>([]);
  const [groupInviteBusy, setGroupInviteBusy] = useState(false);
  const [groupActionBusy, setGroupActionBusy] = useState(false);
  const [groupMemberBusyId, setGroupMemberBusyId] = useState<string | null>(null);
  const [sessionActionBusy, setSessionActionBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mobileChat, setMobileChat] = useState(false);
  const [pinnedChatIds, setPinnedChatIds] = useState<string[]>([]);
  const [pinnedOwner, setPinnedOwner] = useState<string | null>(null);
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [archivedChatIds, setArchivedChatIds] = useState<string[]>([]);
  const [archiveOwner, setArchiveOwner] = useState<string | null>(null);
  const [showArchivedChats, setShowArchivedChats] = useState(false);
  const [chatFolders, setChatFolders] = useState<ChatFolder[]>([]);
  const [chatFolderMap, setChatFolderMap] = useState<Record<string, string>>({});
  const [activeFolderId, setActiveFolderId] = useState('all');
  const [folderOwner, setFolderOwner] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'chats' | 'contacts' | 'settings' | 'profile' | 'gifts'>('chats');
  const [theme, setTheme] = useState<'glass' | 'midnight' | 'dark' | 'light'>(() => (localStorage.getItem('zenx-theme') as 'glass' | 'midnight' | 'dark' | 'light') || 'dark');
  const [chatWallpaper, setChatWallpaper] = useState<'graphite' | 'midnight' | 'blue' | 'plum'>(() => (localStorage.getItem('zenx-chat-wallpaper') as 'graphite' | 'midnight' | 'blue' | 'plum') || 'graphite');
  const [recentCalls, setRecentCalls] = useState<RecentCall[]>([]);
  const [recentCallsOwner, setRecentCallsOwner] = useState<string | null>(null);
  const lastCallRecordRef = useRef<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileName, setProfileName] = useState('');
  const [profileUsername, setProfileUsername] = useState('');
  const [profileBio, setProfileBio] = useState('');
  const [profileBusy, setProfileBusy] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const [profileStatus, setProfileStatus] = useState(() => localStorage.getItem('zenx-profile-status') || 'На связи');
  const [notificationsEnabled, setNotificationsEnabled] = useState(() => localStorage.getItem('zenx-notifications') === 'on');
  const [pushSubscriptionActive, setPushSubscriptionActive] = useState(false);
  const [pushDevices, setPushDevices] = useState<PushDevice[]>([]);
  const [pushDeviceBusyId, setPushDeviceBusyId] = useState<string | null>(null);
  const [enterToSend, setEnterToSend] = useState(() => localStorage.getItem('zenx-enter-to-send') !== 'off');
  const [showMessagePreviews, setShowMessagePreviews] = useState(() => localStorage.getItem('zenx-message-previews') !== 'off');
  const [showOnlineStatus, setShowOnlineStatus] = useState(() => localStorage.getItem('zenx-online-status') !== 'off');
  const [showTypingStatus, setShowTypingStatus] = useState(() => localStorage.getItem('zenx-typing-status') !== 'off');
  const [showTimestamps, setShowTimestamps] = useState(() => localStorage.getItem('zenx-timestamps') !== 'off');
  const [messageFont, setMessageFont] = useState<'small' | 'normal' | 'large'>(() => (localStorage.getItem('zenx-message-font') as 'small' | 'normal' | 'large') || 'normal');
  const [soundEnabled, setSoundEnabled] = useState(() => localStorage.getItem('zenx-sounds') !== 'off');
  const [reducedMotion, setReducedMotion] = useState(() => localStorage.getItem('zenx-reduced-motion') === 'on');
  const [compactMode, setCompactMode] = useState(() => localStorage.getItem('zenx-compact') === 'on');
  const [giftCatalog, setGiftCatalog] = useState<GiftItem[]>(giftFallback);
  const [walletCoins, setWalletCoins] = useState<number | null>(null);
  const [receivedGifts, setReceivedGifts] = useState(0);
  const [giftNote, setGiftNote] = useState('');
  const [giftBusy, setGiftBusy] = useState(false);
  const [giftInventory, setGiftInventory] = useState<GiftInventoryItem[]>([]);
  const [giftStoreTab, setGiftStoreTab] = useState<'shop' | 'inventory'>('shop');
  const [giftRarityFilter, setGiftRarityFilter] = useState<'all' | GiftRarityKey>('all');
  const [giftSearch, setGiftSearch] = useState('');
  const [giftSort, setGiftSort] = useState<'featured' | 'price-low' | 'price-high'>('featured');
  const [selectedGift, setSelectedGift] = useState<GiftItem | null>(null);
  const [forwardingMessage, setForwardingMessage] = useState<Message | null>(null);
  const [forwardBusy, setForwardBusy] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState<number | null>(null);
  const [editingMessageBody, setEditingMessageBody] = useState('');
  const [messageActionBusy, setMessageActionBusy] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [recordingKind, setRecordingKind] = useState<'voice' | 'circle' | null>(null);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [callSeconds, setCallSeconds] = useState(0);
  const [recordingPreview, setRecordingPreview] = useState<MediaStream | null>(null);
  const [cameraFacing, setCameraFacing] = useState<'user' | 'environment'>('user');
  const [cameraBusy, setCameraBusy] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchEnabled, setTorchEnabled] = useState(false);
  const [circleReview, setCircleReview] = useState<{ blob: Blob; url: string; duration: number; name: string; conversationId: string } | null>(null);
  const [circleReviewPlaying, setCircleReviewPlaying] = useState(false);
  const [circleReviewMuted, setCircleReviewMuted] = useState(true);
  const circleReviewVideoRef = useRef<HTMLVideoElement | null>(null);
  const circleCameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const recordTargetConversationRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordingTimerRef = useRef<number | null>(null);
  const cancelRecordingRef = useRef(false);
  const recordStartedAtRef = useRef(0);
  const localCallVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteCallVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteCallAudioRef = useRef<HTMLAudioElement | null>(null);
  const sendingMessageRef = useRef(false);

  useEffect(() => {
    if (!recordingKind) { setRecordingSeconds(0); return; }
    const tick = () => setRecordingSeconds(Math.max(0, Math.floor((Date.now() - recordStartedAtRef.current) / 1000)));
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [recordingKind]);

  useEffect(() => {
    const userId = session?.user.id;
    if (!userId) {
      setPinnedChatIds([]);
      setPinnedOwner(null);
      return;
    }
    let stored: unknown = [];
    try { stored = JSON.parse(localStorage.getItem(`zenx-pinned-chats:${userId}`) || '[]'); } catch { stored = []; }
    setPinnedChatIds(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []);
    setPinnedOwner(userId);
  }, [session?.user.id]);

  useEffect(() => {
    const userId = session?.user.id;
    if (!userId) { setArchivedChatIds([]); setArchiveOwner(null); return; }
    let stored: unknown = [];
    try { stored = JSON.parse(localStorage.getItem(`zenx-archived-chats:${userId}`) || '[]'); } catch { stored = []; }
    setArchivedChatIds(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []);
    setArchiveOwner(userId);
  }, [session?.user.id]);

  useEffect(() => {
    if (!session?.user.id || archiveOwner !== session.user.id) return;
    try { localStorage.setItem(`zenx-archived-chats:${session.user.id}`, JSON.stringify(archivedChatIds)); } catch { /* Local archive remains available for this session. */ }
  }, [archivedChatIds, archiveOwner, session?.user.id]);

  useEffect(() => {
    const userId = session?.user.id;
    if (!userId) { setChatFolders([]); setChatFolderMap({}); setFolderOwner(null); return; }
    let folders: unknown = [];
    let assignments: unknown = {};
    try { folders = JSON.parse(localStorage.getItem(`zenx-chat-folders:${userId}`) || '[]'); } catch { folders = []; }
    try { assignments = JSON.parse(localStorage.getItem(`zenx-chat-folder-map:${userId}`) || '{}'); } catch { assignments = {}; }
    setChatFolders(Array.isArray(folders) ? folders.filter((item): item is ChatFolder => Boolean(item && typeof item.id === 'string' && typeof item.name === 'string' && typeof item.color === 'string')) : []);
    setChatFolderMap(assignments && typeof assignments === 'object' && !Array.isArray(assignments) ? assignments as Record<string, string> : {});
    setFolderOwner(userId);
  }, [session?.user.id]);

  useEffect(() => {
    if (!session?.user.id || folderOwner !== session.user.id) return;
    try {
      localStorage.setItem(`zenx-chat-folders:${session.user.id}`, JSON.stringify(chatFolders));
      localStorage.setItem(`zenx-chat-folder-map:${session.user.id}`, JSON.stringify(chatFolderMap));
    } catch { /* Folder settings remain active for this session. */ }
  }, [chatFolders, chatFolderMap, folderOwner, session?.user.id]);

  useEffect(() => {
    if (!session?.user.id || pinnedOwner !== session.user.id) return;
    try { localStorage.setItem(`zenx-pinned-chats:${session.user.id}`, JSON.stringify(pinnedChatIds)); } catch { /* Local pinning remains available for this session. */ }
  }, [pinnedChatIds, pinnedOwner, session?.user.id]);

  useEffect(() => {
    if (!supabase) { setAuthReady(true); return; }
    let active = true;
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      if (!active) return;
      setSession(next);
      if (event === 'PASSWORD_RECOVERY') {
        setRecoveryMode(true);
        setNotice('Введи новий пароль для свого акаунта.');
      } else if (event === 'SIGNED_OUT') {
        setRecoveryMode(false);
        setNewPassword('');
        setNotice('');
      }
    });
    void supabase.auth.getSession()
      .then(({ data: sessionData, error }) => {
        if (!active) return;
        if (error) setNotice(authErrorMessage(error));
        setSession(sessionData.session);
      })
      .catch(error => {
        if (active) setNotice(authErrorMessage(error));
      })
      .finally(() => {
        if (active) setAuthReady(true);
      });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const refreshUnreadCounts = useCallback(async () => {
    const requestId = ++unreadRefreshRequestRef.current;
    if (!supabase || !session?.user.id) {
      setUnreadCounts({});
      return;
    }
    const { data, error } = await supabase.rpc('get_unread_message_counts');
    if (requestId !== unreadRefreshRequestRef.current) return;
    if (error) {
      console.warn('ZENX unread count refresh failed:', error);
      return;
    }
    const next: Record<string, number> = {};
    for (const row of data ?? []) {
      const count = Number(row.unread_count);
      if (typeof row.conversation_id === 'string' && Number.isFinite(count) && count > 0) {
        next[row.conversation_id] = count;
      }
    }
    setUnreadCounts(next);
  }, [session?.user.id]);

  useEffect(() => {
    void refreshUnreadCounts();
  }, [refreshUnreadCounts]);

  useEffect(() => {
    if (!session?.user.id) return;
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refreshUnreadCounts();
    };
    document.addEventListener('visibilitychange', refreshWhenVisible);
    window.addEventListener('focus', refreshWhenVisible);
    window.addEventListener('online', refreshWhenVisible);
    return () => {
      document.removeEventListener('visibilitychange', refreshWhenVisible);
      window.removeEventListener('focus', refreshWhenVisible);
      window.removeEventListener('online', refreshWhenVisible);
    };
  }, [session?.user.id, refreshUnreadCounts]);

  useEffect(() => {
    const total = Object.values(unreadCounts).reduce((sum, count) => sum + count, 0);
    document.title = total > 0
      ? `(${total > 99 ? '99+' : total}) ZENX MESSENGER`
      : 'ZENX MESSENGER';
    if (typeof navigator !== 'undefined') {
      const badgeApi = navigator as Navigator & {
        setAppBadge?: (count?: number) => Promise<void>;
        clearAppBadge?: () => Promise<void>;
      };
      if (total > 0 && badgeApi.setAppBadge) {
        void badgeApi.setAppBadge(total).catch(() => undefined);
      } else if (total === 0 && badgeApi.clearAppBadge) {
        void badgeApi.clearAppBadge().catch(() => undefined);
      }
    }
  }, [unreadCounts]);

  const loadChats = useCallback(async () => {
    if (!supabase || !session?.user) return;
    setBusy(true);
    const { data: favoriteId, error: favoriteError } = await supabase.rpc('get_or_create_saved_conversation');
    if (favoriteError) setNotice(favoriteError.message);
    const { data, error } = await supabase.from('conversations')
      .select('id,kind,title,created_at,conversation_members(user_id,role,profiles(id,username,display_name,avatar_url)),messages(id,conversation_id,sender_id,body,created_at,reply_to_message_id,forwarded_from_name)')
      .order('created_at', { ascending: false })
      .order('created_at', { ascending: false, referencedTable: 'messages' })
      .order('id', { ascending: false, referencedTable: 'messages' })
      .limit(CHAT_MESSAGE_PAGE_SIZE, { referencedTable: 'messages' });
    if (error) {
      setNotice(error.message);
    } else {
      const nextHistory: Record<string, boolean> = {};
      const mapped = (data ?? []).map((row: any) => {
        const recent = (row.messages ?? []) as Message[];
        nextHistory[row.id] = recent.length === CHAT_MESSAGE_PAGE_SIZE;
        return {
          id: row.id, kind: row.kind, title: row.title, created_at: row.created_at,
          members: (row.conversation_members ?? []).map((m: any) => m.profiles).filter(Boolean),
          memberRoles: Object.fromEntries((row.conversation_members ?? []).filter((m: any) => m.user_id && m.role).map((m: any) => [m.user_id, m.role])),
          messages: recent.sort((a: Message, b: Message) =>
            a.created_at.localeCompare(b.created_at) || a.id - b.id),
        };
      }) as Chat[];
      setHistoryHasMore(nextHistory);
      setChats(mapped);
      const saved = mapped.find(chat => chat.kind === 'saved');
      setActiveId(current => current && mapped.some(chat => chat.id === current)
        ? current
        : (typeof favoriteId === 'string' ? favoriteId : saved?.id ?? mapped[0]?.id ?? null));
    }
    setBusy(false);
  }, [session?.user?.id]);

  useEffect(() => {
    if (session) {
      loadChats();
    } else {
      setChats([]);
      setActiveId(null);
      setSavedMessages([]);
      setHistoryHasMore({});
      setHistoryBusyId(null);
      historyScrollRestoreRef.current = null;
      setRealtimeStatus('connecting');
    }
  }, [session, loadChats]);

  useEffect(() => {
    if (!supabase || !session?.user.id) { setSavedMessages([]); return; }
    let alive = true;
    supabase.from('saved_messages')
      .select('id,message_id,created_at,messages(id,conversation_id,sender_id,body,created_at,reply_to_message_id,forwarded_from_name)')
      .order('created_at', { ascending: false })
      .limit(200)
      .then(({ data, error }) => {
        if (!alive) return;
        if (error) { setNotice(error.message); return; }
        setSavedMessages((data ?? []).filter((row: any) => row.messages).map((row: any) => ({
          id: row.id, message_id: row.message_id, created_at: row.created_at, message: row.messages as Message,
        })));
      });
    return () => { alive = false; };
  }, [session?.user.id]);
  
  useEffect(() => {
    const client = supabase;
    const userId = session?.user.id;
    if (!client || !userId) return;
    const channel = client.channel(`zenx-saved-messages-${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'saved_messages', filter: `user_id=eq.${userId}` }, async () => {
        const { data, error } = await client.from('saved_messages')
          .select('id,message_id,created_at,messages(id,conversation_id,sender_id,body,created_at,reply_to_message_id,forwarded_from_name)')
          .order('created_at', { ascending: false }).limit(200);
        if (!error) setSavedMessages((data ?? []).filter((row: any) => row.messages).map((row: any) => ({
          id: row.id, message_id: row.message_id, created_at: row.created_at, message: row.messages as Message,
        })));
      })
      .subscribe();
    return () => { void client.removeChannel(channel); };
  }, [session?.user.id]);

  useEffect(() => {
    const client = supabase;
    const userId = session?.user.id;
    if (!client || !userId) { setPrivateNotes([]); return; }
    let alive = true;
    const refreshNotes = async () => {
      const { data, error } = await client.from('private_notes')
        .select('id,user_id,body,created_at,updated_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(200);
      if (alive && !error) setPrivateNotes((data ?? []) as PrivateNote[]);
      if (alive && error) setNotice(error.message);
    };
    void refreshNotes();
    const channel = client.channel(`zenx-private-notes-${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'private_notes', filter: `user_id=eq.${userId}` }, () => { void refreshNotes(); })
      .subscribe();
    return () => { alive = false; void client.removeChannel(channel); };
  }, [session?.user.id]);

  useEffect(() => {
    if (!supabase || !session?.user.id) return;
    let alive = true;
    Promise.all([
      supabase.from('wallets').select('coins').eq('user_id', session.user.id).maybeSingle(),
      supabase.from('user_gifts').select('id', { count: 'exact', head: true }).eq('recipient_id', session.user.id),
      supabase.from('gift_catalog').select('code,title,emoji,price').eq('active', true).order('price'),
      supabase.from('gift_inventory').select('gift_code,quantity').eq('user_id', session.user.id).order('gift_code'),
    ]).then(([wallet, gifts, catalog, inventory]) => {
      if (!alive) return;
      if (!wallet.error && wallet.data) setWalletCoins(wallet.data.coins);
      if (!gifts.error) setReceivedGifts(gifts.count ?? 0);
      if (!catalog.error && catalog.data?.length) setGiftCatalog(catalog.data as GiftItem[]);
      if (!inventory.error && inventory.data) setGiftInventory(inventory.data as GiftInventoryItem[]);
    });
    return () => { alive = false; };
  }, [session?.user.id]);



  async function buyGift(item: GiftItem) {
    if (!supabase || !session?.user.id) return;
    setGiftBusy(true); setNotice('');
    const { error } = await supabase.rpc('buy_gift', { p_gift_code: item.code, p_quantity: 1 });
    if (error) setNotice(error.message);
    else {
      setNotice('Подарунок «' + item.title + '» додано до колекції!');
      const [{ data: wallet }, { data: inventory }] = await Promise.all([
        supabase.from('wallets').select('coins').eq('user_id', session.user.id).maybeSingle(),
        supabase.from('gift_inventory').select('gift_code,quantity').eq('user_id', session.user.id).order('gift_code'),
      ]);
      if (wallet) setWalletCoins(wallet.coins);
      if (inventory) setGiftInventory(inventory as GiftInventoryItem[]);
      setSelectedGift(null);
    }
    setGiftBusy(false);
  }

  async function sendGift(item: GiftItem) {
    if (!supabase || !current || !session?.user.id) return;
    setGiftBusy(true); setNotice('');
    const { data: giftId, error } = await supabase.rpc('send_gift', {
      p_conversation_id: current.id,
      p_gift_code: item.code,
      p_note: giftNote.trim() || null,
    });
    if (error) setNotice(error.message);
    else {
      if (giftId) {
        const { data: giftMessage, error: lookupError } = await supabase.from('messages')
          .select('id,conversation_id')
          .eq('conversation_id', current.id)
          .eq('sender_id', session.user.id)
          .ilike('body', `%${giftId}%`)
          .maybeSingle();
        if (lookupError) console.warn('ZENX gift push lookup failed:', lookupError);
        else if (giftMessage) notifyNewMessage(giftMessage as Pick<Message, 'id' | 'conversation_id'>);
      }
      setNotice('Подарунок «' + item.title + '» надіслано!');
      if (soundEnabled) playUiSound('gift');
      setGiftNote('');
      const [{ data: wallet }, { data: inventory }] = await Promise.all([
        supabase.from('wallets').select('coins').eq('user_id', session.user.id).maybeSingle(),
        supabase.from('gift_inventory').select('gift_code,quantity').eq('user_id', session.user.id).order('gift_code'),
      ]);
      if (wallet) setWalletCoins(wallet.coins);
      if (inventory) setGiftInventory(inventory as GiftInventoryItem[]);
    }
    setGiftBusy(false);
  }

  useEffect(() => {
    if (!supabase || !session?.user.id) return;
    let alive = true;
    supabase.from('profiles').select('id,username,display_name,avatar_url,bio').eq('id', session.user.id).single()
      .then(({ data, error }) => {
        if (!alive) return;
        if (error) { setNotice(error.message); return; }
        const row = data as Profile;
        setProfile(row); setProfileName(row.display_name); setProfileUsername(row.username); setProfileBio(row.bio ?? '');
      });
    return () => { alive = false; };
  }, [session?.user.id]);

  async function uploadAvatar(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file || !supabase || !session?.user.id) return;

    const allowedTypes: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'image/avif': 'avif',
    };
    const extension = allowedTypes[file.type];
    if (!extension) {
      setNotice('Поддерживаются только JPG, PNG, WebP и AVIF.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setNotice('Размер фото не должен превышать 5 МБ.');
      return;
    }

    const userId = session.user.id;
    const previousAvatarPath = profile?.avatar_url?.split('/profile-avatars/')[1]?.split('?')[0] ?? null;
    const previewUrl = URL.createObjectURL(file);
    setAvatarPreviewUrl(previewUrl);
    const uniqueId = typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const path = `${userId}/${uniqueId}.${extension}`;

    setAvatarBusy(true);
    setNotice('');
    try {
      const { error: uploadError } = await supabase.storage
        .from('profile-avatars')
        .upload(path, file, { contentType: file.type, cacheControl: '3600', upsert: false });
      if (uploadError) throw uploadError;

      const { data: publicData } = supabase.storage.from('profile-avatars').getPublicUrl(path);
      const { data, error } = await supabase.from('profiles')
        .update({ avatar_url: publicData.publicUrl })
        .eq('id', userId)
        .select('id,username,display_name,avatar_url,bio')
        .single();

      if (error) {
        await supabase.storage.from('profile-avatars').remove([path]);
        throw error;
      }

      const updatedProfile = data as Profile;
      setProfile(updatedProfile);
      setPeople(items => items.map(person => person.id === userId ? updatedProfile : person));
      setChats(items => items.map(chat => ({
        ...chat,
        members: chat.members.map(member => member.id === userId ? updatedProfile : member),
      })));
      if (previousAvatarPath) {
        const oldPath = decodeURIComponent(previousAvatarPath);
        if (oldPath !== path) void supabase.storage.from('profile-avatars').remove([oldPath]);
      }
      setNotice('Фото профиля обновлено.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Не удалось загрузить фото профиля.');
    } finally {
      URL.revokeObjectURL(previewUrl);
      setAvatarPreviewUrl(null);
      setAvatarBusy(false);
    }
  }

  async function saveProfile(event: React.FormEvent) {
    event.preventDefault();
    if (!supabase || !session?.user.id) return;
    const cleanName = profileName.trim();
    const cleanUsername = profileUsername.trim().toLowerCase().replace(/^@/, '');
    const cleanBio = profileBio.trim();
    if (cleanBio.length > 160) { setNotice('Опис профілю має містити не більше 160 символів.'); return; }
    if (cleanName.length < 1 || cleanName.length > 60) { setNotice('Ім’я має містити від 1 до 60 символів.'); return; }
    if (!/^[a-z0-9_]{3,24}$/.test(cleanUsername)) { setNotice('ZENX ID: 3–24 символи, лише латинські літери, цифри та _.'); return; }
    setProfileBusy(true); setNotice('');
    const { data, error } = await supabase.from('profiles').update({ display_name: cleanName, username: cleanUsername, bio: cleanBio || null }).eq('id', session.user.id).select('id,username,display_name,avatar_url,bio').single();
    if (error) setNotice(error.code === '23505' ? 'Цей ZENX ID уже зайнятий.' : error.message);
    else { setProfile(data as Profile); setNotice('Профіль успішно оновлено.'); }
    setProfileBusy(false);
  }

  function changeProfileStatus(value: string) {
    setProfileStatus(value);
    localStorage.setItem('zenx-profile-status', value);
  }

  async function copyZenxId() {
    const value = profile?.username ? `@${profile.username}` : '';
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setNotice('ZENX ID скопирован.');
    } catch {
      setNotice(`Твой ZENX ID: ${value}`);
    }
  }

  async function toggleNotifications() {
    const client = supabase;
    const userId = session?.user.id;
    if (!client || !userId) {
      setNotice('Сначала войди в аккаунт ZENX.');
      return;
    }

    if (isNativeAndroidPlatform()) {
      try {
        if (notificationsEnabled) {
          if (isNativePushBuildConfigured()) await unregisterNativePush(client, userId);
          localStorage.setItem('zenx-notifications', 'off');
          setNotificationsEnabled(false);
          setPushSubscriptionActive(false);
          setNotice('Push-уведомления отключены на этом Android-устройстве.');
        } else {
          await registerNativePush(client, userId, true);
          localStorage.setItem('zenx-notifications', 'on');
          setNotificationsEnabled(true);
          setPushSubscriptionActive(true);
          setNotice('Android-устройство зарегистрировано для Push-уведомлений.');
        }
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'Не удалось настроить FCM на Android.');
      }
      return;
    }

    if (notificationsEnabled) {
      try {
        const registration = 'serviceWorker' in navigator
          ? await navigator.serviceWorker.getRegistration()
          : undefined;
        const subscription = await registration?.pushManager?.getSubscription();
        if (subscription) {
          const { error } = await client.from('push_subscriptions')
            .delete()
            .eq('user_id', userId)
            .eq('endpoint', subscription.endpoint);
          if (error) throw error;
          await subscription.unsubscribe();
        }
        localStorage.setItem('zenx-notifications', 'off');
        setNotificationsEnabled(false);
        setPushSubscriptionActive(false);
        setNotice('Push-уведомления отключены на этом устройстве.');
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'Не удалось отключить Push.');
      }
      return;
    }

    if (typeof Notification === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      setNotice('Это устройство или браузер не поддерживает Web Push. Открой ZENX в поддерживаемом браузере.');
      return;
    }
    if (!window.isSecureContext) {
      setNotice('Для Push требуется защищённое HTTPS-соединение.');
      return;
    }
    if (!VAPID_PUBLIC_KEY) {
      setNotice('Web Push ещё не настроен: добавь VITE_VAPID_PUBLIC_KEY в настройки сборки.');
      return;
    }

    let createdHere = false;
    let subscription: PushSubscription | null = null;
    try {
      const permission = Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission();
      if (permission !== 'granted') {
        setNotice('Разреши уведомления для ZENX в настройках браузера.');
        return;
      }

      const applicationServerKey = decodeVapidPublicKey(VAPID_PUBLIC_KEY);
      if (applicationServerKey.length !== 65) {
        throw new Error('VAPID public key имеет неверный формат.');
      }
      const registration = await navigator.serviceWorker.ready;
      subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: applicationServerKey as unknown as BufferSource,
        });
        createdHere = true;
      }

      await persistPushSubscription(client, userId, subscription);
      localStorage.setItem('zenx-notifications', 'on');
      setNotificationsEnabled(true);
      setPushSubscriptionActive(true);
      setNotice('Push-подписка этого устройства сохранена.');
    } catch (error) {
      if (createdHere && subscription) {
        try { await subscription.unsubscribe(); } catch { /* Keep the original registration error. */ }
      }
      setNotice(error instanceof Error ? error.message : 'Не удалось подключить Push-уведомления.');
    }
  }
  function toggleEnterToSend() {
    setEnterToSend(value => { localStorage.setItem('zenx-enter-to-send', value ? 'off' : 'on'); return !value; });
  }
  function toggleMessagePreviews() {
    setShowMessagePreviews(value => { localStorage.setItem('zenx-message-previews', value ? 'off' : 'on'); return !value; });
  }
  function toggleOnlineStatus() {
    setShowOnlineStatus(value => { localStorage.setItem('zenx-online-status', value ? 'off' : 'on'); return !value; });
  }
  function toggleTypingStatus() {
    const next = !showTypingStatus;
    localStorage.setItem('zenx-typing-status', next ? 'on' : 'off');
    setShowTypingStatus(next);
    if (!next) {
      setPeerTyping(false);
      if (peerTypingTimeoutRef.current !== null) {
        window.clearTimeout(peerTypingTimeoutRef.current);
        peerTypingTimeoutRef.current = null;
      }
    }
  }
  function toggleShareTypingStatus() {
    const next = !shareTypingStatus;
    localStorage.setItem('zenx-share-typing', next ? 'on' : 'off');
    setShareTypingStatus(next);
    if (!next) {
      const channel = typingChannelRef.current;
      const userId = session?.user.id;
      if (typingTimeoutRef.current !== null) {
        window.clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = null;
      }
      if (channel && userId) {
        void channel.send({ type: 'broadcast', event: 'typing', payload: { user_id: userId, is_typing: false } });
      }
    }
  }
  function toggleTimestamps() {
    setShowTimestamps(value => { localStorage.setItem('zenx-timestamps', value ? 'off' : 'on'); return !value; });
  }
  function changeMessageFont(value: 'small' | 'normal' | 'large') {
    setMessageFont(value);
    localStorage.setItem('zenx-message-font', value);
  }
  function resetPreferences() {
    ['zenx-theme','zenx-notifications','zenx-sounds','zenx-reduced-motion','zenx-compact','zenx-enter-to-send','zenx-message-previews','zenx-online-status','zenx-typing-status','zenx-share-typing','zenx-timestamps','zenx-message-font'].forEach(key => localStorage.removeItem(key));
    setTheme('glass');
    setNotificationsEnabled(false);
    setSoundEnabled(true);
    setReducedMotion(false);
    setCompactMode(false);
    setEnterToSend(true);
    setShowMessagePreviews(true);
    setShowOnlineStatus(true);
    setShowTypingStatus(true);
    setShareTypingStatus(true);
    setShowTimestamps(true);
    changeMessageFont('normal');
    setNotice('Настройки сброшены.');
  }
  function toggleSound() {
    setSoundEnabled(value => { localStorage.setItem('zenx-sounds', value ? 'off' : 'on'); return !value; });
  }
  function toggleReducedMotion() {
    setReducedMotion(value => { localStorage.setItem('zenx-reduced-motion', value ? 'off' : 'on'); return !value; });
  }
  function toggleCompactMode() {
    setCompactMode(value => { localStorage.setItem('zenx-compact', value ? 'off' : 'on'); return !value; });
  }

  useEffect(() => {
    const client = supabase;
    const userId = session?.user?.id;
    if (!client || !userId) return;

    let alive = true;
    const syncActiveChat = async () => {
      const conversationId = activeId;
      if (!conversationId) return;
      const { data, error } = await client.from('messages')
        .select('id,conversation_id,sender_id,body,created_at,reply_to_message_id,forwarded_from_name')
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(CHAT_MESSAGE_PAGE_SIZE);
      if (!alive || error || !data) return;
      const recent = (data as Message[]).reverse();
      if (recent.length < CHAT_MESSAGE_PAGE_SIZE) {
        setHistoryHasMore(existing => ({ ...existing, [conversationId]: false }));
      }
      setChats(existing => existing.map(chat => {
        if (chat.id !== conversationId) return chat;
        const merged = new Map(chat.messages.map(message => [message.id, message]));
        for (const message of recent) merged.set(message.id, message);
        return {
          ...chat,
          messages: [...merged.values()].sort((a, b) =>
            a.created_at.localeCompare(b.created_at) || a.id - b.id),
        };
      }));
    };

    const channel = client.channel('zenx-live-messages')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, payload => {
        if (payload.eventType === 'DELETE') {
          const old = payload.old as { id?: number };
          if (typeof old?.id !== 'number') return;
          setChats(existing => existing.map(chat => ({
            ...chat,
            messages: chat.messages.filter(message => message.id !== old.id),
          })));
          void refreshUnreadCounts();
          return;
        }

        const next = payload.new as Message;
        if (!next?.conversation_id || typeof next.id !== 'number') return;
        void refreshUnreadCounts();

        if (
          payload.eventType === 'INSERT' &&
          notificationsEnabled &&
          !pushSubscriptionActive &&
          document.hidden &&
          next.sender_id !== userId &&
          !(activeTab === 'chats' && next.conversation_id === activeId) &&
          typeof Notification !== 'undefined' &&
          Notification.permission === 'granted'
        ) {
          const isAttachment = next.body.startsWith(MEDIA_PREFIX) || next.body.startsWith('ZENX_GIFT:');
          const body = !showMessagePreviews || isAttachment
            ? 'Тебе пришло новое сообщение.'
            : next.body.slice(0, 120);
          void (async () => {
            const options: NotificationOptions = {
              body,
              tag: 'zenx-message-' + next.conversation_id,
              icon: new URL('zenx-icon.svg', window.location.href).href,
              badge: new URL('zenx-icon.svg', window.location.href).href,
              data: { conversationId: next.conversation_id },
            };
            if ('serviceWorker' in navigator) {
              const registration = await navigator.serviceWorker.ready;
              if (typeof registration.showNotification === 'function') {
                await registration.showNotification('Новое сообщение в ZENX', options);
                return;
              }
            }
            const notification = new Notification('Новое сообщение в ZENX', options);
            notification.onclick = () => {
              window.focus();
              setActiveId(next.conversation_id);
              setActiveTab('chats');
              setMobileChat(true);
              notification.close();
            };
          })().catch(error => console.warn('ZENX notification failed:', error));
        }

        setChats(existing => existing.map(chat => {
          if (chat.id !== next.conversation_id) return chat;
          const found = chat.messages.some(message => message.id === next.id);
          if (payload.eventType === 'UPDATE') {
            return found
              ? { ...chat, messages: chat.messages.map(message => message.id === next.id ? next : message) }
              : chat;
          }
          if (found) return chat;
          return {
            ...chat,
            messages: [...chat.messages, next].sort((a, b) =>
              a.created_at.localeCompare(b.created_at) || a.id - b.id),
          };
        }));
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'message_reads', filter: `user_id=eq.${userId}` }, () => { void refreshUnreadCounts(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversation_members', filter: `user_id=eq.${userId}` }, () => loadChats())
      .subscribe(status => {
        if (!alive) return;
        if (status === 'SUBSCRIBED') {
          setRealtimeStatus('connected');
          void refreshUnreadCounts();
          void syncActiveChat();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          setRealtimeStatus('disconnected');
        }
      });

    const handleOffline = () => { if (alive) setRealtimeStatus('disconnected'); };
    const handleOnline = () => { if (alive) setRealtimeStatus('connecting'); };
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    return () => {
      alive = false;
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      void client.removeChannel(channel);
    };
  }, [session?.user?.id, loadChats, refreshUnreadCounts, notificationsEnabled, pushSubscriptionActive, activeId, activeTab, showMessagePreviews]);

  useEffect(() => {
    const client = supabase;
    if (!client || !session?.user.id) return;
    const userId = session.user.id;
    const channel = client.channel(`zenx-incoming-calls-${userId}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'call_signals',
        filter: `recipient_id=eq.${userId}`,
      }, payload => {
        const signal = payload.new as { conversation_id?: string; event_type?: string };
        if (signal.event_type !== 'offer' || !signal.conversation_id) return;
        setActiveId(signal.conversation_id);
        setActiveTab('chats');
        setMobileChat(true);
      })
      .subscribe();
    return () => { void client.removeChannel(channel); };
  }, [session?.user.id]);

  useEffect(() => { localStorage.setItem('zenx-theme', theme); }, [theme]);
  useEffect(() => { localStorage.setItem('zenx-chat-wallpaper', chatWallpaper); }, [chatWallpaper]);

  useEffect(() => {
    let alive = true;
    const client = supabase;
    const userId = session?.user.id;
    if (
      isNativeAndroidPlatform() ||
      !notificationsEnabled ||
      !client ||
      !userId ||
      !VAPID_PUBLIC_KEY ||
      typeof Notification === 'undefined' ||
      !('serviceWorker' in navigator) ||
      !('PushManager' in window)
    ) {
      setPushSubscriptionActive(false);
      return () => { alive = false; };
    }

    void (async () => {
      if (Notification.permission !== 'granted') {
        if (alive) setPushSubscriptionActive(false);
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        if (alive) setPushSubscriptionActive(false);
        return;
      }
      await persistPushSubscription(client, userId, subscription);
      if (alive) setPushSubscriptionActive(true);
    })().catch(error => {
      console.warn('ZENX Push subscription sync failed:', error);
      if (alive) setPushSubscriptionActive(false);
    });

    return () => { alive = false; };
  }, [notificationsEnabled, session?.user.id]);


  useEffect(() => {
    let alive = true;
    const client = supabase;
    const userId = session?.user.id;
    if (!client || !userId) {
      setPushDevices([]);
      return () => { alive = false; };
    }

    void client.from('device_push_tokens')
      .select('id,platform,device_name,token,created_at,updated_at')
      .order('updated_at', { ascending: false })
      .then(({ data, error }) => {
        if (!alive) return;
        if (error) {
          console.warn('ZENX device registry load failed:', error.message);
          return;
        }
        setPushDevices((data ?? []) as PushDevice[]);
      });

    return () => { alive = false; };
  }, [session?.user.id, notificationsEnabled, pushSubscriptionActive]);

  useEffect(() => {
    if (!isNativeAndroidPlatform()) return;
    let alive = true;
    let listener: Awaited<ReturnType<typeof addNativePushActionListener>> = null;
    void addNativePushActionListener(conversationId => {
      if (!alive) return;
      setActiveId(conversationId);
      setActiveTab('chats');
      setMobileChat(true);
      setNotice('');
      window.setTimeout(() => { void loadChats(); }, 0);
    }).then(handle => {
      listener = handle;
    }).catch(error => console.warn('ZENX native push listener failed:', error));
    return () => {
      alive = false;
      void listener?.remove();
    };
  }, []);

  useEffect(() => {
    const client = supabase;
    const userId = session?.user.id;
    if (!notificationsEnabled || !client || !userId || !isNativeAndroidPlatform() || !isNativePushBuildConfigured() || pushSubscriptionActive) return;
    let alive = true;
    void registerNativePush(client, userId, false).then(() => {
      if (alive) setPushSubscriptionActive(true);
    }).catch(error => {
      console.warn('ZENX native FCM token sync failed:', error);
      if (alive) setPushSubscriptionActive(false);
    });
    return () => { alive = false; };
  }, [notificationsEnabled, pushSubscriptionActive, session?.user.id]);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const handleWorkerMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; conversationId?: string } | null;
      if (data?.type !== 'ZENX_OPEN_CONVERSATION' || !data.conversationId) return;
      setActiveId(data.conversationId);
      setActiveTab('chats');
      setMobileChat(true);
      setNotice('');
    };
    navigator.serviceWorker.addEventListener('message', handleWorkerMessage);
    return () => navigator.serviceWorker.removeEventListener('message', handleWorkerMessage);
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);
    const conversationId = url.searchParams.get('openConversation');
    if (!conversationId || !chats.some(chat => chat.id === conversationId)) return;
    setActiveId(conversationId);
    setActiveTab('chats');
    setMobileChat(true);
    url.searchParams.delete('openConversation');
    window.history.replaceState(window.history.state, '', url);
  }, [chats]);

  const favoriteChat = chats.find(chat => chat.kind === 'saved') ?? null;
  const current = chats.find(chat => chat.id === activeId) ?? null;
  const currentMessages = current
    ? current.messages.filter(message => !chatSearchQuery.trim() || message.body.toLocaleLowerCase().includes(chatSearchQuery.trim().toLocaleLowerCase()))
    : [];
  const canManagePinnedMessages = current?.kind === 'direct' || (current?.kind === 'group' && ['owner', 'admin'].includes(current.memberRoles?.[session?.user.id ?? ''] ?? ''));

  const loadOlderMessages = useCallback(async () => {
    const chat = current;
    if (!supabase || !chat || historyBusyId === chat.id || !historyHasMore[chat.id]) return;
    const oldest = chat.messages[0];
    if (!oldest) {
      setHistoryHasMore(existing => ({ ...existing, [chat.id]: false }));
      return;
    }

    const scrollNode = messagesScrollRef.current;
    if (scrollNode) {
      historyScrollRestoreRef.current = {
        chatId: chat.id,
        scrollHeight: scrollNode.scrollHeight,
        scrollTop: scrollNode.scrollTop,
      };
    }
    setHistoryBusyId(chat.id);

    try {
      const cursor = `created_at.lt.${oldest.created_at},and(created_at.eq.${oldest.created_at},id.lt.${oldest.id})`;
      const { data, error } = await supabase.from('messages')
        .select('id,conversation_id,sender_id,body,created_at,reply_to_message_id,forwarded_from_name')
        .eq('conversation_id', chat.id)
        .or(cursor)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(CHAT_MESSAGE_PAGE_SIZE);

      if (error) throw error;
      const older = ((data ?? []) as Message[]).reverse();
      setHistoryHasMore(existing => ({ ...existing, [chat.id]: older.length === CHAT_MESSAGE_PAGE_SIZE }));
      if (older.length) {
        setChats(existing => existing.map(item => {
          if (item.id !== chat.id) return item;
          const merged = new Map(older.map(message => [message.id, message]));
          for (const message of item.messages) merged.set(message.id, message);
          return {
            ...item,
            messages: [...merged.values()].sort((a, b) =>
              a.created_at.localeCompare(b.created_at) || a.id - b.id),
          };
        }));
      } else {
        historyScrollRestoreRef.current = null;
      }
    } catch (error) {
      historyScrollRestoreRef.current = null;
      setNotice(error instanceof Error ? error.message : 'Не удалось загрузить старые сообщения.');
    } finally {
      setHistoryBusyId(existing => existing === chat.id ? null : existing);
    }
  }, [current, historyBusyId, historyHasMore]);

  useEffect(() => {
    const restore = historyScrollRestoreRef.current;
    if (!restore) return;
    if (restore.chatId !== current?.id) {
      historyScrollRestoreRef.current = null;
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      if (historyScrollRestoreRef.current !== restore) return;
      const node = messagesScrollRef.current;
      if (node) node.scrollTop = restore.scrollTop + (node.scrollHeight - restore.scrollHeight);
      historyScrollRestoreRef.current = null;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [current?.id, current?.messages.length]);
  useEffect(() => {
    const userId = session?.user.id;
    if (!userId) { setRecentCalls([]); setRecentCallsOwner(null); return; }
    let stored: unknown = [];
    try { stored = JSON.parse(localStorage.getItem(`zenx-recent-calls:${userId}`) || '[]'); } catch { stored = []; }
    setRecentCalls(Array.isArray(stored) ? stored.filter((item): item is RecentCall =>
      Boolean(item && typeof item.id === 'string' && typeof item.conversation_id === 'string'
        && typeof item.contact_name === 'string' && typeof item.created_at === 'string'
        && (item.direction === 'incoming' || item.direction === 'outgoing')
        && typeof item.video === 'boolean')) : []);
    setRecentCallsOwner(userId);
  }, [session?.user.id]);

  useEffect(() => {
    const userId = session?.user.id;
    if (!userId || recentCallsOwner !== userId) return;
    try { localStorage.setItem(`zenx-recent-calls:${userId}`, JSON.stringify(recentCalls.slice(0, 40))); } catch { /* Local call history remains in memory. */ }
  }, [recentCalls, recentCallsOwner, session?.user.id]);

  const visibleGiftCatalog = giftCatalog.filter(item => (giftRarityFilter === 'all' || getGiftRarity(item).key === giftRarityFilter) && item.title.toLowerCase().includes(giftSearch.trim().toLowerCase())).sort((a,b) => giftSort === 'price-low' ? a.price-b.price : giftSort === 'price-high' ? b.price-a.price : 0);
  const ownedGiftKinds = giftInventory.filter(item => item.quantity > 0).length;
  const giftCollectionProgress = giftCatalog.length ? Math.round((ownedGiftKinds / giftCatalog.length) * 100) : 0;
  const otherMembers = (chat: Chat) => chat.members.filter(member => member.id !== session?.user.id);
  const chatName = (chat: Chat) => chat.kind === 'saved' ? 'Избранное' : chat.kind === 'direct'
    ? otherMembers(chat)[0]?.display_name ?? otherMembers(chat)[0]?.username ?? 'Новий чат'
    : chat.title ?? 'Група ZENX';
  const chatAvatarUrl = (chat: Chat) => chat.kind === 'direct' ? otherMembers(chat)[0]?.avatar_url ?? null : null;
  const currentAvatarUrl = avatarPreviewUrl ?? profile?.avatar_url ?? null;
  const chatPreview = (body?: string) => {
    if (!body) return 'Почни розмову';
    const gift = parseGiftMessage(body);
    if (gift) return '🎁 Подарок: ' + gift.gift_title;
    const media = parseMediaBody(body);
    if (!media) return body;
    if (media.kind === 'image') return '📷 Фото';
    if (media.kind === 'video') return '🎬 Відео';
    if (media.kind === 'circle') return '🔵 Відеокружок';
    if (media.kind === 'voice') return '🎙 Голосове повідомлення';
    return '📎 ' + media.name;
  };
  useEffect(() => {
    if (activeTab !== 'chats' || jumpMessageId === null) return;
    const frame = window.requestAnimationFrame(() => {
      const target = document.getElementById('message-' + jumpMessageId);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setJumpMessageId(null);
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeTab, activeId, jumpMessageId, chats]);

  useEffect(() => {
    closeCircleCamera();
    discardCircleReview();
    setReplyTarget(null);
    setReactionPickerFor(null);
    setEmojiPickerOpen(false);
    if (activeId && session?.user.id) setDraft(localStorage.getItem(`zenx-chat-draft:${session.user.id}:${activeId}`) ?? '');
    else setDraft('');
  }, [activeId, session?.user.id]);

  useEffect(() => {
    const client = supabase;
    const userId = session?.user.id;
    const conversationId = activeTab === 'chats' && current?.kind !== 'saved' ? current?.id ?? null : null;
    if (!client || !userId || !conversationId) {
      setMessageReads([]);
      return;
    }
    let alive = true;
    const refreshReads = async () => {
      const { data, error } = await client.from('message_reads')
        .select('message_id,user_id,read_at')
        .eq('conversation_id', conversationId);
      if (alive && !error) setMessageReads((data ?? []) as MessageRead[]);
    };
    const markVisibleMessagesRead = async () => {
      const { error } = await client.rpc('mark_conversation_messages_read', {
        p_conversation_id: conversationId,
      });
      if (error) {
        console.warn('ZENX mark conversation as read failed:', error);
        return;
      }
      await refreshUnreadCounts();
    };
    void refreshReads();
    void markVisibleMessagesRead();
    const channel = client.channel(`zenx-reads-${conversationId}-${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'message_reads', filter: `conversation_id=eq.${conversationId}` }, () => { void refreshReads(); })
      .subscribe();
    return () => { alive = false; void client.removeChannel(channel); };
  }, [session?.user.id, activeTab, current?.id, current?.messages.length, current?.kind, refreshUnreadCounts]);

  useEffect(() => {
    const client = supabase;
    const userId = session?.user.id;
    const conversationId = current?.id && current.kind !== 'saved' ? current.id : null;
    if (!client || !userId || !conversationId) { setPinnedMessages([]); return; }
    let alive = true;
    const refresh = async () => {
      const { data: pins, error: pinsError } = await client.from('pinned_messages')
        .select('conversation_id,message_id,pinned_by,pinned_at')
        .eq('conversation_id', conversationId)
        .order('pinned_at', { ascending: false })
        .limit(10);
      if (!alive) return;
      if (pinsError) {
        console.warn('ZENX pinned messages are unavailable. Apply migration 0022_pinned_messages.sql:', pinsError);
        setPinnedMessages([]);
        return;
      }
      if (!pins?.length) { setPinnedMessages([]); return; }
      const { data: messages, error: messagesError } = await client.from('messages')
        .select('id,conversation_id,sender_id,body,created_at,reply_to_message_id,forwarded_from_name')
        .eq('conversation_id', conversationId)
        .in('id', pins.map(pin => pin.message_id));
      if (!alive) return;
      if (messagesError) {
        console.warn('ZENX pinned message details could not be loaded:', messagesError);
        setPinnedMessages(pins as PinnedMessage[]);
        return;
      }
      const byId = new Map((messages ?? []).map(message => [message.id, message as Message]));
      setPinnedMessages((pins as PinnedMessage[]).map(pin => ({ ...pin, message: byId.get(pin.message_id) ?? null })));
    };
    void refresh();
    const channel = client.channel(`zenx-pinned-${conversationId}-${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pinned_messages', filter: `conversation_id=eq.${conversationId}` }, () => { void refresh(); })
      .subscribe();
    return () => { alive = false; void client.removeChannel(channel); };
  }, [session?.user.id, current?.id, current?.kind]);

  useEffect(() => {
    const client = supabase;
    const userId = session?.user.id;
    const conversationId = current?.id ?? null;
    if (!client || !userId || !conversationId) { setMessageReactions([]); return; }
    let alive = true;
    const refresh = async () => {
      const { data, error } = await client.from('message_reactions').select('id,message_id,conversation_id,user_id,emoji').eq('conversation_id', conversationId);
      if (alive && !error) setMessageReactions((data ?? []) as MessageReaction[]);
    };
    void refresh();
    const channel = client.channel(`zenx-reactions-${conversationId}-${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'message_reactions', filter: `conversation_id=eq.${conversationId}` }, () => { void refresh(); })
      .subscribe();
    return () => { alive = false; void client.removeChannel(channel); };
  }, [session?.user.id, current?.id, current?.kind]);

  useEffect(() => {
    const client = supabase;
    const userId = session?.user.id;
    const conversationId = activeTab === 'chats' && current?.kind !== 'saved' ? current?.id : null;
    const peerId = current?.kind === 'direct' ? otherMembers(current)[0]?.id : null;
    if (!client || !userId || !conversationId) { setPeerOnline(false); setPeerTyping(false); return; }
    let alive = true;
    const channel = client.channel(`zenx-live-${conversationId}`, { config: { presence: { key: userId } } });
    typingChannelRef.current = channel;
    channel
      .on('presence', { event: 'sync' }, () => {
        if (!alive) return;
        const state = channel.presenceState() as Record<string, Array<{ user_id?: string }>>;
        setPeerOnline(Boolean(peerId && state[peerId]?.length));
      })
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (!alive || !peerId || payload?.user_id !== peerId) return;
        const isTyping = Boolean(payload.is_typing) && showTypingStatus;
        setPeerTyping(isTyping);
        if (peerTypingTimeoutRef.current !== null) {
          window.clearTimeout(peerTypingTimeoutRef.current);
          peerTypingTimeoutRef.current = null;
        }
        if (isTyping) {
          peerTypingTimeoutRef.current = window.setTimeout(() => {
            setPeerTyping(false);
            peerTypingTimeoutRef.current = null;
          }, 3000);
        }
      })
      .subscribe(async status => {
        if (status === 'SUBSCRIBED') {
          if (showOnlineStatus) await channel.track({ user_id: userId, online_at: new Date().toISOString() });
        }
      });
    return () => {
      alive = false;
      if (typingChannelRef.current === channel) typingChannelRef.current = null;
      if (typingTimeoutRef.current !== null) window.clearTimeout(typingTimeoutRef.current);
      if (peerTypingTimeoutRef.current !== null) window.clearTimeout(peerTypingTimeoutRef.current);
      setPeerTyping(false);
      void channel.send({ type: 'broadcast', event: 'typing', payload: { user_id: userId, is_typing: false } });
      void client.removeChannel(channel);
    };
  }, [session?.user.id, activeTab, current?.id, current?.kind, showOnlineStatus, showTypingStatus]);

  const call = useWebRTCCall(supabase, session?.user.id, activeTab === 'chats' ? current?.id : undefined, current?.kind === 'direct' ? otherMembers(current)[0]?.id : undefined);
  function recordRecentCall(direction: 'incoming' | 'outgoing', video: boolean) {
    if (!current || current.kind !== 'direct' || !session?.user.id) return;
    const peer = otherMembers(current)[0];
    const entry: RecentCall = {
      id: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Date.now()),
      conversation_id: current.id,
      contact_name: peer?.display_name ?? peer?.username ?? chatName(current),
      created_at: new Date().toISOString(),
      direction,
      video,
    };
    setRecentCalls(existing => [entry, ...existing].slice(0, 40));
  }

  useEffect(() => {
    if (call.status === 'incoming' || call.status === 'calling') {
      const direction = call.status === 'incoming' ? 'incoming' : 'outgoing';
      const key = `${current?.id ?? ''}:${direction}`;
      if (current?.kind === 'direct' && lastCallRecordRef.current !== key) {
        recordRecentCall(direction, call.videoEnabled);
        lastCallRecordRef.current = key;
      }
    } else if (call.status === 'idle' || call.status === 'ended') {
      lastCallRecordRef.current = null;
    }
  }, [call.status, call.videoEnabled, current?.id, current?.kind]);


  useEffect(() => {
    if (call.status !== 'connected') { setCallSeconds(0); return; }
    const startedAt = Date.now();
    const tick = () => setCallSeconds(Math.floor((Date.now() - startedAt) / 1000));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [call.status]);

  useEffect(() => {
    if (localCallVideoRef.current && call.localStream) {
      localCallVideoRef.current.srcObject = call.localStream;
      void localCallVideoRef.current.play().catch(() => undefined);
    }
    if (remoteCallVideoRef.current && call.remoteStream) {
      remoteCallVideoRef.current.srcObject = call.remoteStream;
      void remoteCallVideoRef.current.play().catch(() => undefined);
    }
    if (remoteCallAudioRef.current && call.remoteStream) {
      remoteCallAudioRef.current.srcObject = call.remoteStream;
      void remoteCallAudioRef.current.play().catch(() => undefined);
    }
  }, [call.localStream, call.remoteStream, call.videoEnabled, call.status]);
  const filtered = useMemo(() => chats.filter(chat => chat.kind !== 'saved').filter(chat => {
    const name = chatName(chat).toLowerCase();
    const last = chat.messages.at(-1)?.body.toLowerCase() ?? '';
    return name.includes(query.toLowerCase()) || last.includes(query.toLowerCase());
  }), [chats, query, session?.user?.id]);


  const visibleChats = useMemo(() => filtered
    .filter(chat => showArchivedChats ? archivedChatIds.includes(chat.id) : !archivedChatIds.includes(chat.id))
    .filter(chat => showArchivedChats || activeFolderId === 'all' || (chatFolderMap[chat.id] || 'none') === activeFolderId)
    .filter(chat => !pinnedOnly || pinnedChatIds.includes(chat.id))
    .sort((a, b) => Number(pinnedChatIds.includes(b.id)) - Number(pinnedChatIds.includes(a.id))),
    [filtered, pinnedOnly, pinnedChatIds, archivedChatIds, showArchivedChats, activeFolderId, chatFolderMap]);

  function togglePinnedChat(chatId: string) {
    setPinnedChatIds(existing => existing.includes(chatId)
      ? existing.filter(id => id !== chatId)
      : [...existing, chatId]);
  }

  function createChatFolder() {
    const name = window.prompt('Название новой папки');
    const clean = name?.trim().slice(0, 24);
    if (!clean) return;
    if (chatFolders.some(folder => folder.name.toLowerCase() === clean.toLowerCase())) {
      setNotice('Папка с таким названием уже существует.');
      return;
    }
    const palette = ['#8d7aff','#4da9d8','#38b995','#d99a48','#d56c9b','#7189d8'];
    setChatFolders(existing => [...existing, { id: crypto.randomUUID(), name: clean, color: palette[existing.length % palette.length] }]);
  }

  function assignChatFolder(chatId: string, folderId: string) {
    setChatFolderMap(existing => {
      const next = { ...existing };
      if (folderId === 'none') delete next[chatId];
      else next[chatId] = folderId;
      return next;
    });
  }

  function deleteChatFolder(folderId: string) {
    const folder = chatFolders.find(item => item.id === folderId);
    if (!folder || !window.confirm(`Удалить папку «${folder.name}»? Чаты останутся в общем списке.`)) return;
    setChatFolders(existing => existing.filter(item => item.id !== folderId));
    setChatFolderMap(existing => Object.fromEntries(Object.entries(existing).filter(([, id]) => id !== folderId)));
    if (activeFolderId === folderId) setActiveFolderId('all');
  }

  function toggleArchivedChat(chatId: string) {
    setArchivedChatIds(existing => existing.includes(chatId)
      ? existing.filter(id => id !== chatId)
      : [...existing, chatId]);
    if (activeId === chatId) setMobileChat(false);
  }

  const filteredSavedMessages = useMemo(() => savedMessages.filter(saved => {
    const chat = chats.find(item => item.id === saved.message.conversation_id);
    const haystack = (chat ? chatName(chat) + ' ' : '') + chatPreview(saved.message.body);
    return haystack.toLowerCase().includes(query.toLowerCase());
  }), [savedMessages, chats, query, session?.user?.id]);

  async function searchAllMessages() {
    const term = query.trim();
    const requestId = ++searchRequestIdRef.current;
    if (!supabase || !session?.user.id || term.length < 2) {
      setSearchResults([]);
      setSearchActive(Boolean(term));
      setSearchBusy(false);
      return;
    }
    const patternTerm = term.split('').map(character =>
      character === '%' || character === '_' || character.charCodeAt(0) === 92
        ? String.fromCharCode(92) + character
        : character
    ).join('');
    setSearchBusy(true);
    setSearchActive(true);
    try {
      const { data, error } = await supabase.from('messages')
        .select('id,conversation_id,sender_id,body,created_at,reply_to_message_id,forwarded_from_name')
        .ilike('body', `%${patternTerm}%`)
        .order('created_at', { ascending: false })
        .limit(100);
      if (requestId !== searchRequestIdRef.current) return;
      if (error) {
        setNotice(error.message);
        setSearchResults([]);
      } else {
        setSearchResults((data ?? []) as Message[]);
      }
    } catch (error) {
      if (requestId === searchRequestIdRef.current) {
        setNotice(error instanceof Error ? error.message : 'Не удалось выполнить поиск.');
        setSearchResults([]);
      }
    } finally {
      if (requestId === searchRequestIdRef.current) setSearchBusy(false);
    }
  }

  function openSearchResult(message: Message) {
    searchRequestIdRef.current += 1;
    setSearchBusy(false);
    setChats(existing => existing.map(chat => chat.id === message.conversation_id
      ? { ...chat, messages: [...chat.messages.filter(item => item.id !== message.id), message].sort((a,b) => a.created_at.localeCompare(b.created_at)) }
      : chat));
    setActiveId(message.conversation_id);
    setActiveTab('chats');
    setMobileChat(true);
    setSearchActive(false);
    setPinnedOnly(false);
    setJumpMessageId(message.id);
  }

  async function authenticate(event: React.FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) { setNotice('Введи адресу електронної пошти.'); return; }
    if (authMode === 'signup' && password.length < 10) {
      setNotice('Новий пароль має містити щонайменше 10 символів.');
      return;
    }

    setAuthBusy(true);
    setNotice('');
    try {
      const redirectTo = window.location.origin + window.location.pathname;
      const result = authMode === 'signup'
        ? await supabase.auth.signUp({
            email: normalizedEmail,
            password,
            options: {
              data: { display_name: displayName.trim() || 'ZENX User' },
              emailRedirectTo: redirectTo,
            },
          })
        : await supabase.auth.signInWithPassword({ email: normalizedEmail, password });

      if (result.error) {
        setNotice(authErrorMessage(result.error));
      } else if (authMode === 'signup' && !result.data.session) {
        setEmail(normalizedEmail);
        setPassword('');
        setShowPassword(false);
        if (result.data.user?.identities?.length === 0) {
          setNotice('Схоже, акаунт із цією поштою вже існує. Спробуй увійти або відновити пароль.');
        } else {
          setConfirmationPending(true);
          setNotice('Лист із посиланням для підтвердження надіслано. Перевір пошту та папку «Спам».');
        }
      }
    } catch (error) {
      setNotice(authErrorMessage(error));
    } finally {
      setAuthBusy(false);
    }
  }

  async function resendConfirmation() {
    const normalizedEmail = email.trim().toLowerCase();
    if (!supabase || !normalizedEmail) {
      setNotice('Введи адресу електронної пошти.');
      return;
    }
    setAuthBusy(true);
    setNotice('');
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: normalizedEmail,
        options: { emailRedirectTo: window.location.origin + window.location.pathname },
      });
      setNotice(error
        ? authErrorMessage(error)
        : 'Якщо адреса ще не підтверджена, лист надіслано. Перевір папку «Спам».');
    } catch (error) {
      setNotice(authErrorMessage(error));
    } finally {
      setAuthBusy(false);
    }
  }

  async function resetPassword() {
    const normalizedEmail = email.trim().toLowerCase();
    if (!supabase || !normalizedEmail) {
      setNotice('Спочатку введи email.');
      return;
    }
    setAuthBusy(true);
    setNotice('');
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
        redirectTo: window.location.origin + window.location.pathname,
      });
      setNotice(error
        ? authErrorMessage(error)
        : 'Якщо для цієї адреси є акаунт, лист для відновлення пароля надіслано.');
    } catch (error) {
      setNotice(authErrorMessage(error));
    } finally {
      setAuthBusy(false);
    }
  }

  async function updateAccountPassword(event: React.FormEvent) {
    event.preventDefault();
    if (!supabase || !session) return;
    if (newPassword.length < 10) {
      setNotice('Новий пароль має містити щонайменше 10 символів.');
      return;
    }
    setAuthBusy(true);
    setNotice('');
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        setNotice(authErrorMessage(error));
      } else {
        setRecoveryMode(false);
        setNewPassword('');
        setShowPassword(false);
        setNotice('Пароль успішно оновлено.');
      }
    } catch (error) {
      setNotice(authErrorMessage(error));
    } finally {
      setAuthBusy(false);
    }
  }

  function notifyNewMessage(message: Pick<Message, 'id' | 'conversation_id'>) {
    const client = supabase;
    if (!client) return;
    void client.functions.invoke('send-push-notification', {
      body: { conversationId: message.conversation_id, messageId: message.id },
    }).then(({ error }) => {
      if (error) console.warn('ZENX Push invocation failed:', error.message);
    }).catch(error => console.warn('ZENX Push request failed:', error));
  }

  async function signOut() {
    const client = supabase;
    const userId = session?.user.id;
    if (client && userId && isNativeAndroidPlatform() && isNativePushBuildConfigured()) {
      try { await unregisterNativePush(client, userId); }
      catch (error) { console.warn('ZENX native FCM cleanup failed during sign-out:', error); }
    }
    if (client && userId && 'serviceWorker' in navigator) {
      try {
        const registration = await navigator.serviceWorker.getRegistration();
        const subscription = await registration?.pushManager?.getSubscription();
        if (subscription) {
          const { error } = await client.from('push_subscriptions')
            .delete()
            .eq('user_id', userId)
            .eq('endpoint', subscription.endpoint);
          if (error) console.warn('ZENX Push unregistration failed:', error);
          await subscription.unsubscribe();
        }
      } catch (error) {
        console.warn('ZENX Push cleanup failed during sign-out:', error);
      }
    }
    localStorage.setItem('zenx-notifications', 'off');
    setNotificationsEnabled(false);
    setPushSubscriptionActive(false);
    if (client) await client.auth.signOut();
  }

  async function revokePushDevice(device: PushDevice) {
    if (!supabase || !session?.user.id || pushDeviceBusyId) return;
    setPushDeviceBusyId(device.id);
    try {
      const { error } = await supabase.from('device_push_tokens')
        .delete()
        .eq('id', device.id)
        .eq('user_id', session.user.id);
      if (error) throw error;

      if (localStorage.getItem('zenx-fcm-token') === device.token) {
        try { await unregisterNativePush(supabase, session.user.id); }
        catch (error) { console.warn('ZENX local FCM unregistration failed:', error); }
        localStorage.setItem('zenx-notifications', 'off');
        setNotificationsEnabled(false);
        setPushSubscriptionActive(false);
      }

      setPushDevices(existing => existing.filter(item => item.id !== device.id));
      setNotice('Доступ выбранного устройства отозван.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Не удалось отозвать устройство.');
    } finally {
      setPushDeviceBusyId(null);
    }
  }

  async function signOutOtherSessions() {
    if (!supabase || sessionActionBusy) return;
    setSessionActionBusy(true);
    setNotice('');
    try {
      const { error } = await supabase.auth.signOut({ scope: 'others' });
      if (error) setNotice('Не удалось завершить остальные сеансы: ' + authErrorMessage(error));
      else setNotice('Остальные сеансы завершены. Это устройство осталось подключённым.');
    } catch (error) {
      setNotice('Не удалось завершить остальные сеансы: ' + authErrorMessage(error));
    } finally {
      setSessionActionBusy(false);
    }
  }

  async function loadPeople() {
    if (!supabase || !session?.user.id) return [];
    const { data, error } = await supabase.from('profiles')
      .select('id,username,display_name,avatar_url,bio')
      .neq('id', session.user.id)
      .order('display_name')
      .limit(100);
    if (error) { setNotice(error.message); return []; }
    const loaded = (data ?? []) as Profile[];
    setPeople(loaded);
    return loaded;
  }

  async function openPeople() {
    if (!supabase) return;
    setShowPeople(false);
    setMobileChat(false);
    setActiveTab('contacts');
    setNotice('');
    await loadPeople();
  }

  async function inviteFriends() {
    const url = window.location.origin;
    try {
      if (navigator.share) await navigator.share({ title: 'ZENX MESSENGER', text: 'Присоединяйся ко мне в ZENX MESSENGER', url });
      else { await navigator.clipboard.writeText(url); setNotice('Ссылка на ZENX скопирована.'); }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setNotice('Не удалось поделиться ссылкой.');
    }
  }

  async function openGroupCreator() {
    if (!supabase) return;
    setGroupTitle('');
    setGroupMemberIds([]);
    setShowCreateGroup(true);
    if (!people.length) await loadPeople();
  }

  async function createGroup(event: React.FormEvent) {
    event.preventDefault();
    if (!supabase || !session?.user.id) return;
    const title = groupTitle.trim();
    if (title.length < 2 || title.length > 60) {
      setNotice('Название группы должно содержать от 2 до 60 символов.');
      return;
    }
    if (!groupMemberIds.length) {
      setNotice('Выбери хотя бы одного участника.');
      return;
    }
    setGroupBusy(true);
    setNotice('');
    const { data, error } = await supabase.rpc('create_group_conversation', {
      p_title: title,
      p_member_ids: groupMemberIds,
    });
    if (error) {
      setNotice(error.message);
    } else {
      await loadChats();
      setActiveId(data as string);
      setActiveTab('chats');
      setMobileChat(true);
      setShowCreateGroup(false);
      setNotice('Группа создана. Можно отправлять сообщения.');
    }
    setGroupBusy(false);
  }

  async function openGroupManagement() {
    const group = chats.find(chat => chat.id === activeId && chat.kind === 'group');
    if (!group) return;
    setGroupTitleDraft(group.title ?? '');
    setGroupInviteIds([]);
    setShowGroupManagement(true);
    if (!people.length) await loadPeople();
  }

  async function inviteGroupMembers() {
    const group = chats.find(chat => chat.id === activeId && chat.kind === 'group');
    const role = group?.memberRoles?.[session?.user.id ?? ''];
    if (!supabase || !group || (role !== 'owner' && role !== 'admin') || groupInviteBusy) return;
    if (!groupInviteIds.length) { setNotice('Выбери хотя бы одного участника для приглашения.'); return; }
    setGroupInviteBusy(true);
    setNotice('');
    try {
      const { data, error } = await supabase.rpc('add_group_members', { p_conversation_id: group.id, p_member_ids: groupInviteIds });
      if (error) throw error;
      const added = Number(data ?? 0);
      await loadChats();
      setGroupInviteIds([]);
      setNotice(added > 0 ? `Добавлено участников: ${added}.` : 'Выбранные пользователи уже состоят в группе.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Не удалось добавить участников.');
    } finally {
      setGroupInviteBusy(false);
    }
  }

  async function changeGroupMemberRole(member: Profile, nextRole: 'admin' | 'member') {
    const group = chats.find(chat => chat.id === activeId && chat.kind === 'group');
    const actorRole = group?.memberRoles?.[session?.user.id ?? ''];
    if (!supabase || !group || actorRole !== 'owner' || member.id === session?.user.id || groupMemberBusyId) return;
    setGroupMemberBusyId(member.id);
    setNotice('');
    try {
      const { error } = await supabase.rpc('set_group_member_role', {
        p_conversation_id: group.id,
        p_member_id: member.id,
        p_role: nextRole,
      });
      if (error) throw error;
      setChats(existing => existing.map(chat => chat.id === group.id
        ? { ...chat, memberRoles: { ...chat.memberRoles, [member.id]: nextRole } }
        : chat));
      setNotice(nextRole === 'admin' ? 'Участник назначен администратором.' : 'Права администратора сняты.');
      void loadChats();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Не удалось изменить роль участника.');
    } finally {
      setGroupMemberBusyId(null);
    }
  }

  async function removeGroupMember(member: Profile) {
    const group = chats.find(chat => chat.id === activeId && chat.kind === 'group');
    const actorRole = group?.memberRoles?.[session?.user.id ?? ''];
    const targetRole = group?.memberRoles?.[member.id] ?? 'member';
    const canRemove = actorRole === 'owner' || (actorRole === 'admin' && targetRole === 'member');
    if (!supabase || !group || !canRemove || member.id === session?.user.id || groupMemberBusyId) return;
    if (!window.confirm('Удалить ' + member.display_name + ' из группы «' + (group.title ?? 'Группа ZENX') + '»?')) return;
    setGroupMemberBusyId(member.id);
    setNotice('');
    try {
      const { error } = await supabase.rpc('remove_group_member', {
        p_conversation_id: group.id,
        p_member_id: member.id,
      });
      if (error) throw error;
      setChats(existing => existing.map(chat => {
        if (chat.id !== group.id) return chat;
        const nextRoles = { ...chat.memberRoles };
        delete nextRoles[member.id];
        return {
          ...chat,
          members: chat.members.filter(item => item.id !== member.id),
          memberRoles: nextRoles,
        };
      }));
      setNotice(member.display_name + ' удалён(а) из группы.');
      void loadChats();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Не удалось удалить участника.');
    } finally {
      setGroupMemberBusyId(null);
    }
  }

  async function renameCurrentGroup(event: React.FormEvent) {
    event.preventDefault();
    const group = chats.find(chat => chat.id === activeId && chat.kind === 'group');
    const role = group?.memberRoles?.[session?.user.id ?? ''];
    const title = groupTitleDraft.trim();
    if (!supabase || !group || (role !== 'owner' && role !== 'admin')) return;
    if (title.length < 2 || title.length > 60) {
      setNotice('Название группы должно содержать от 2 до 60 символов.');
      return;
    }
    setGroupActionBusy(true);
    setNotice('');
    try {
      const { error } = await supabase.rpc('rename_group_conversation', {
        p_conversation_id: group.id,
        p_title: title,
      });
      if (error) setNotice(error.message);
      else {
        setChats(existing => existing.map(chat => chat.id === group.id ? { ...chat, title } : chat));
        setShowGroupManagement(false);
        setNotice('Название группы обновлено.');
      }
    } catch (error) {
      setNotice(authErrorMessage(error));
    } finally {
      setGroupActionBusy(false);
    }
  }

  async function leaveCurrentGroup() {
    const group = chats.find(chat => chat.id === activeId && chat.kind === 'group');
    if (!supabase || !group || groupActionBusy) return;
    const confirmed = window.confirm('Покинуть группу «' + (group.title ?? 'Группа ZENX') + '»? Ты больше не будешь видеть её сообщения.');
    if (!confirmed) return;
    setGroupActionBusy(true);
    setNotice('');
    try {
      const { data, error } = await supabase.rpc('leave_group_conversation', {
        p_conversation_id: group.id,
      });
      if (error) {
        setNotice(error.message);
      } else {
        setChats(existing => existing.filter(chat => chat.id !== group.id));
        setUnreadCounts(existing => {
          const next = { ...existing };
          delete next[group.id];
          return next;
        });
        setShowGroupManagement(false);
        setActiveId(null);
        setMobileChat(false);
        setNotice(data ? 'Ты вышел из группы. Владельцем автоматически назначен другой участник.' : 'Ты вышел из группы.');
        void refreshUnreadCounts();
      }
    } catch (error) {
      setNotice(authErrorMessage(error));
    } finally {
      setGroupActionBusy(false);
    }
  }

  async function startChat(person: Profile) {
    if (!supabase) return;
    setBusy(true); setNotice('');
    const { data, error } = await supabase.rpc('create_direct_conversation', { p_other_user_id: person.id });
    if (error) setNotice(error.message);
    else { await loadChats(); setActiveId(data as string); setShowPeople(false); setActiveTab('chats'); setMobileChat(true); }
    setBusy(false);
  }


  async function saveEditedMessage(event: React.FormEvent) {
    event.preventDefault();
    const body = editingMessageBody.trim();
    if (!supabase || !session?.user.id || editingMessageId === null || !body) return;
    setMessageActionBusy(true);
    const { data, error } = await supabase.from('messages')
      .update({ body, edited_at: new Date().toISOString() })
      .eq('id', editingMessageId).eq('sender_id', session.user.id)
      .select('id,conversation_id,sender_id,body,created_at,reply_to_message_id,forwarded_from_name').single();
    if (error) setNotice(error.message);
    else {
      setChats(existing => existing.map(chat => ({ ...chat, messages: chat.messages.map(message => message.id === editingMessageId ? data as Message : message) })));
      setSavedMessages(existing => existing.map(saved => saved.message_id === editingMessageId ? { ...saved, message: data as Message } : saved));
      setEditingMessageId(null); setEditingMessageBody('');
    }
    setMessageActionBusy(false);
  }

  async function deleteMessage(messageId: number) {
    if (!supabase || !session?.user.id || !window.confirm('Видалити це повідомлення?')) return;
    setMessageActionBusy(true);
    const { error } = await supabase.from('messages').delete().eq('id', messageId).eq('sender_id', session.user.id);
    if (error) setNotice(error.message);
    else {
      setChats(existing => existing.map(chat => ({ ...chat, messages: chat.messages.filter(message => message.id !== messageId) })));
      setSavedMessages(existing => existing.filter(saved => saved.message_id !== messageId));
    }
    setMessageActionBusy(false);
  }

  const allowedAttachmentMimes = new Set([
    'image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm',
    'audio/webm','audio/ogg','audio/mp4','audio/mpeg','application/pdf','text/plain','text/csv',
    'application/zip','application/msword','application/vnd.ms-excel','application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ]);
  const attachmentMime = (file: Blob, name: string) => {
    const detected = (file.type || '').split(';')[0].trim().toLowerCase();
    if (allowedAttachmentMimes.has(detected)) return detected;
    const extension = name.split('.').pop()?.toLowerCase() ?? '';
    const byExtension: Record<string, string> = {
      jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif',
      mp4:'video/mp4',webm:'video/webm',ogg:'audio/ogg',mp3:'audio/mpeg',m4a:'audio/mp4',
      pdf:'application/pdf',txt:'text/plain',csv:'text/csv',zip:'application/zip',
      doc:'application/msword',xls:'application/vnd.ms-excel',ppt:'application/vnd.ms-powerpoint',
      docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    };
    return byExtension[extension] ?? '';
  };

  async function togglePinnedMessage(message: Message) {
    const client = supabase;
    const userId = session?.user.id;
    if (!client || !userId || !canManagePinnedMessages || pinBusyMessageId !== null) return;
    const alreadyPinned = pinnedMessages.some(pin => pin.message_id === message.id);
    setPinBusyMessageId(message.id);
    setNotice('');
    try {
      const { error } = await client.rpc(alreadyPinned ? 'unpin_conversation_message' : 'pin_conversation_message', {
        p_conversation_id: message.conversation_id,
        p_message_id: message.id,
      });
      if (error) throw error;
      setPinnedMessages(existing => alreadyPinned
        ? existing.filter(pin => pin.message_id !== message.id)
        : [{ conversation_id: message.conversation_id, message_id: message.id, pinned_by: userId, pinned_at: new Date().toISOString(), message }, ...existing].slice(0, 10));
      setNotice(alreadyPinned ? 'Сообщение откреплено.' : 'Сообщение закреплено для участников чата.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Не удалось изменить закреплённые сообщения.');
    } finally {
      setPinBusyMessageId(null);
    }
  }

  function openPinnedMessage(pin: PinnedMessage) {
    const target = pin.message;
    if (!target || !current) return;
    setChats(existing => existing.map(chat => chat.id === target.conversation_id && !chat.messages.some(item => item.id === target.id)
      ? { ...chat, messages: [...chat.messages, target].sort((a,b) => a.created_at.localeCompare(b.created_at) || a.id - b.id) }
      : chat));
    setChatSearchQuery('');
    setJumpMessageId(target.id);
  }

  async function toggleFavorite(message: Message) {
    const client = supabase;
    const userId = session?.user.id;
    if (!client || !userId || favoriteBusyId !== null) return;
    setFavoriteBusyId(message.id);
    setNotice('');
    try {
      const existing = savedMessages.find(saved => saved.message_id === message.id);
      if (existing) {
        const { error } = await client.from('saved_messages').delete()
          .eq('id', existing.id).eq('user_id', userId);
        if (error) throw error;
        setSavedMessages(current => current.filter(saved => saved.id !== existing.id));
        setNotice('Сообщение удалено из избранного.');
      } else {
        const { data, error } = await client.from('saved_messages')
          .insert({ user_id: userId, message_id: message.id })
          .select('id,message_id,created_at').single();
        if (error) {
          if (error.code === '23505') {
            setNotice('Это сообщение уже есть в избранном.');
            return;
          }
          throw error;
        }
        if (!data) throw new Error('Сервер не подтвердил сохранение сообщения.');
        setSavedMessages(current => [
          { ...data, message },
          ...current.filter(saved => saved.message_id !== message.id),
        ]);
        setNotice('Сообщение добавлено в избранное.');
      }
    } catch (error) {
      console.error('ZENX favorite update failed:', error);
      setNotice(error instanceof Error ? error.message : 'Не удалось обновить избранное. Проверь соединение и доступ к чату.');
      // Reconcile local state with the server after a failed or ambiguous request.
      const { data } = await client.from('saved_messages')
        .select('id,message_id,created_at,messages(id,conversation_id,sender_id,body,created_at,reply_to_message_id,forwarded_from_name)')
        .eq('user_id', userId).order('created_at', { ascending: false }).limit(200);
      if (data) setSavedMessages(data.filter((row: any) => row.messages).map((row: any) => ({
        id: row.id, message_id: row.message_id, created_at: row.created_at, message: row.messages as Message,
      })));
    } finally {
      setFavoriteBusyId(null);
    }
  }

  async function sendPrivateNote(event?: React.FormEvent) {
    event?.preventDefault();
    const body = noteDraft.trim();
    if (!body || !supabase || !session?.user.id || noteBusy) return;
    setNoteBusy(true);
    const { data, error } = await supabase.from('private_notes')
      .insert({ user_id: session.user.id, body })
      .select('id,user_id,body,created_at,updated_at').single();
    if (error) setNotice(error.message);
    else if (data) {
      setPrivateNotes(existing => [data as PrivateNote, ...existing.filter(note => note.id !== data.id)]);
      setNoteDraft('');
      if (soundEnabled) playUiSound('message');
    }
    setNoteBusy(false);
  }

  async function deletePrivateNote(noteId: string) {
    if (!supabase || !session?.user.id) return;
    const { error } = await supabase.from('private_notes').delete().eq('id', noteId).eq('user_id', session.user.id);
    if (error) setNotice(error.message);
    else setPrivateNotes(existing => existing.filter(note => note.id !== noteId));
  }

  function openSavedMessage(saved: SavedMessage) {
    setChats(existing => existing.map(chat => chat.id === saved.message.conversation_id
      ? { ...chat, messages: [...chat.messages.filter(message => message.id !== saved.message_id), saved.message].sort((a,b) => a.created_at.localeCompare(b.created_at)) }
      : chat));
    setActiveId(saved.message.conversation_id);
    setActiveTab('chats');
    setMobileChat(true);
    setJumpMessageId(saved.message_id);
  }

  async function createVideoPoster(videoBlob: Blob): Promise<Blob | null> {
    const objectUrl = URL.createObjectURL(videoBlob);
    return new Promise(resolve => {
      const video = document.createElement('video');
      const canvas = document.createElement('canvas');
      let settled = false;
      const finish = (result: Blob | null) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        video.pause();
        video.removeAttribute('src');
        video.load();
        URL.revokeObjectURL(objectUrl);
        resolve(result);
      };
      const capture = () => {
        const width = video.videoWidth;
        const height = video.videoHeight;
        if (!width || !height) { finish(null); return; }
        const size = Math.min(width, height);
        const sx = Math.floor((width - size) / 2);
        const sy = Math.floor((height - size) / 2);
        canvas.width = 360;
        canvas.height = 360;
        const context = canvas.getContext('2d');
        if (!context) { finish(null); return; }
        context.drawImage(video, sx, sy, size, size, 0, 0, 360, 360);
        canvas.toBlob(blob => finish(blob), 'image/jpeg', 0.78);
      };
      const timeout = window.setTimeout(() => finish(null), 7000);
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.onloadeddata = () => {
        if (video.duration > 0.2) {
          video.onseeked = capture;
          try { video.currentTime = Math.min(0.15, video.duration / 3); }
          catch { capture(); }
        } else capture();
      };
      video.onerror = () => finish(null);
      video.src = objectUrl;
      video.load();
    });
  }

  async function uploadAndSendMedia(
    file: Blob,
    kind: 'image' | 'video' | 'file' | 'voice' | 'circle',
    name: string,
    duration = 0,
    posterBlob?: Blob | null,
    targetConversationId?: string | null,
  ): Promise<boolean> {
    const client = supabase;
    const userId = session?.user.id;
    const conversationId = targetConversationId ?? current?.id ?? null;
    if (!client || !userId || !conversationId) {
      setNotice('Не выбран чат для отправки. Открой нужный диалог и попробуй ещё раз.');
      return false;
    }
    if (!file.size || file.size > 50 * 1024 * 1024) {
      setNotice('Файл пустой или превышает лимит 50 МБ.');
      return false;
    }

    setUploadBusy(true);
    setNotice('');
    const uniqueId = typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const safeName = name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100) || 'attachment';
    const path = `${conversationId}/${userId}/${uniqueId}-${safeName}`;
    const uploadedPaths: string[] = [];

    try {
      const mime = attachmentMime(file, name);
      if (!mime) throw new Error('Формат вложения не поддерживается. Используй MP4, WebM, фото, аудио или документ.');
      const { error: uploadError } = await client.storage.from('chat-media').upload(path, file, {
        contentType: mime,
        cacheControl: '3600',
        upsert: false,
      });
      if (uploadError) throw new Error(`Не удалось загрузить файл: ${uploadError.message}`);
      uploadedPaths.push(path);

      let posterPath: string | undefined;
      if (kind === 'circle' && posterBlob?.size && posterBlob.size <= 2 * 1024 * 1024) {
        const candidatePosterPath = `${conversationId}/${userId}/${uniqueId}-poster.jpg`;
        const { error: posterError } = await client.storage.from('chat-media').upload(candidatePosterPath, posterBlob, {
          contentType: 'image/jpeg',
          cacheControl: '3600',
          upsert: false,
        });
        if (!posterError) {
          posterPath = candidatePosterPath;
          uploadedPaths.push(candidatePosterPath);
        } else {
          console.warn('Video poster upload failed; sending video without a poster.', posterError);
        }
      }

      const media = {
        kind,
        path,
        name: safeName,
        mime,
        size: file.size,
        duration: Math.max(0, Math.round(duration)),
        ...(posterPath ? { poster_path: posterPath } : {}),
      };
      const { data, error } = await client.from('messages')
        .insert({
          conversation_id: conversationId,
          sender_id: userId,
          body: MEDIA_PREFIX + JSON.stringify(media),
        })
        .select('id,conversation_id,sender_id,body,created_at,reply_to_message_id,forwarded_from_name')
        .single();

      if (error) throw new Error(`Файл загружен, но сообщение не сохранилось: ${error.message}`);
      notifyNewMessage(data as Message);

      const targetLoaded = chats.some(chat => chat.id === conversationId);
      setChats(existing => existing.map(chat => chat.id === conversationId && !chat.messages.some(message => message.id === data.id)
        ? { ...chat, messages: [...chat.messages, data as Message] }
        : chat));
      if (!targetLoaded) void loadChats();
      setNotice(kind === 'circle' ? 'Видеокружок отправлен.' : kind === 'voice' ? 'Голосовое отправлено.' : 'Вложение отправлено.');
      return true;
    } catch (error) {
      console.error('ZENX media send failed', { kind, conversationId, name: safeName, size: file.size, error });
      if (uploadedPaths.length) {
        try {
          const { error: cleanupError } = await client.storage.from('chat-media').remove(uploadedPaths);
          if (cleanupError) console.error('ZENX media cleanup failed', cleanupError);
        } catch (cleanupError) {
          console.error('ZENX media cleanup request failed', cleanupError);
        }
      }
      setNotice(error instanceof Error ? error.message : 'Не удалось отправить вложение. Проверь соединение и попробуй снова.');
      return false;
    } finally {
      setUploadBusy(false);
    }
  }

  async function handleFileSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    for (const file of files) {
      const mime = attachmentMime(file, file.name);
      const kind = mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : 'file';
      await uploadAndSendMedia(file, kind, file.name);
    }
  }

  function refreshTorchSupport(stream: MediaStream | null) {
    const track = stream?.getVideoTracks()[0];
    let supported = false;
    try {
      const capabilities = track?.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean }) | undefined;
      supported = Boolean(capabilities?.torch);
    } catch {
      supported = false;
    }
    setTorchSupported(supported);
    if (!supported) setTorchEnabled(false);
  }

  useEffect(() => {
    const video = circleCameraVideoRef.current;
    if (!video || !recordingPreview) return;
    video.srcObject = recordingPreview;
    video.muted = true;
    video.playsInline = true;
    void video.play().catch(error => {
      console.warn('Camera preview autoplay was blocked.', error);
      setNotice('Нажми на предпросмотр, чтобы включить изображение камеры.');
    });
  }, [recordingPreview]);

  async function openCircleCamera() {
    const targetId = current?.id;
    if (!supabase || !session?.user.id || !targetId) {
      setNotice('Сначала открой чат, куда нужно отправить видеокружок.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setNotice('Запись видео не поддерживается этим браузером или WebView.');
      return;
    }
    if (recordingPreview || recordingKind || cameraBusy) return;

    setCameraBusy(true);
    setNotice('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: {
          facingMode: { ideal: 'user' },
          width: { ideal: 720, max: 960 },
          height: { ideal: 720, max: 960 },
          aspectRatio: { ideal: 1 },
          frameRate: { ideal: 30, max: 30 },
        },
      });
      recordStreamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      if (!track) throw new Error('Камера не вернула видеопоток.');
      try {
        await track.applyConstraints({
          width: { ideal: 720 },
          height: { ideal: 720 },
          aspectRatio: { ideal: 1 },
          frameRate: { ideal: 30, max: 30 },
        });
      } catch {
        // Keep the best camera mode supported by this device.
      }
      recordTargetConversationRef.current = targetId;
      setCameraFacing('user');
      setTorchEnabled(false);
      refreshTorchSupport(stream);
      setRecordingPreview(stream);
    } catch (error) {
      console.error('ZENX camera preview failed', error);
      recordStreamRef.current?.getTracks().forEach(track => track.stop());
      recordStreamRef.current = null;
      recordTargetConversationRef.current = null;
      setRecordingPreview(null);
      setNotice(error instanceof Error ? error.message : 'Не удалось открыть камеру. Проверь разрешение на камеру и микрофон.');
    } finally {
      setCameraBusy(false);
    }
  }

  async function switchCircleCamera() {
    const oldStream = recordStreamRef.current;
    const oldTrack = oldStream?.getVideoTracks()[0];
    if (!oldStream || !oldTrack || recordingKind === 'circle' || cameraBusy) return;

    // Capture the active device before stopping it; Android may clear getSettings()
    // once a camera track has been stopped.
    const oldSettings = oldTrack.getSettings();
    const oldDeviceId = oldSettings.deviceId;
    const oldFacing = cameraFacing;
    const nextFacing: 'user' | 'environment' = oldFacing === 'user' ? 'environment' : 'user';
    const audioTracks = oldStream.getAudioTracks();
    setCameraBusy(true);
    setNotice('');

    const constraints = (facing: 'user' | 'environment', deviceId?: string): MediaStreamConstraints => ({
      audio: false,
      video: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: facing } }),
        width: { ideal: 720, max: 960 },
        height: { ideal: 720, max: 960 },
        aspectRatio: { ideal: 1 },
        frameRate: { ideal: 30, max: 30 },
      },
    });
    const acquire = async (facing: 'user' | 'environment') => {
      try {
        return await navigator.mediaDevices.getUserMedia({
          ...constraints(facing),
          video: { ...(constraints(facing).video as MediaTrackConstraints), facingMode: { exact: facing } },
        });
      } catch {
        return navigator.mediaDevices.getUserMedia(constraints(facing));
      }
    };

    // Some Android camera HALs cannot open front and rear cameras simultaneously.
    oldTrack.stop();
    try {
      let nextVideoStream: MediaStream;
      try {
        nextVideoStream = await acquire(nextFacing);
      } catch (facingError) {
        const cameras = (await navigator.mediaDevices.enumerateDevices()).filter(device => device.kind === 'videoinput');
        const oldIndex = cameras.findIndex(device => device.deviceId === oldDeviceId);
        const alternative = cameras.length > 1
          ? cameras[(oldIndex < 0 ? 0 : oldIndex + 1) % cameras.length]
          : null;
        if (!alternative?.deviceId) throw facingError;
        nextVideoStream = await navigator.mediaDevices.getUserMedia(constraints(nextFacing, alternative.deviceId));
      }

      const nextTrack = nextVideoStream.getVideoTracks()[0];
      if (!nextTrack) {
        nextVideoStream.getTracks().forEach(track => track.stop());
        throw new Error('Камера не вернула видеопоток.');
      }
      const nextStream = new MediaStream([...audioTracks, nextTrack]);
      recordStreamRef.current = nextStream;
      setRecordingPreview(nextStream);
      const actualFacing = nextTrack.getSettings().facingMode;
      setCameraFacing(actualFacing === 'environment' || actualFacing === 'user' ? actualFacing : nextFacing);
      setTorchEnabled(false);
      refreshTorchSupport(nextStream);
    } catch (switchError) {
      console.error('ZENX camera switch failed; restoring previous camera.', switchError);
      try {
        const restoredStream = await acquire(oldFacing);
        const restoredTrack = restoredStream.getVideoTracks()[0];
        if (!restoredTrack) throw new Error('Предыдущая камера не восстановилась.');
        const restored = new MediaStream([...audioTracks, restoredTrack]);
        recordStreamRef.current = restored;
        setRecordingPreview(restored);
        setCameraFacing(oldFacing);
        refreshTorchSupport(restored);
        setNotice('Не удалось переключить камеру. Предыдущая камера восстановлена.');
      } catch (restoreError) {
        console.error('ZENX camera restore failed.', restoreError);
        audioTracks.forEach(track => track.stop());
        recordStreamRef.current = null;
        recordTargetConversationRef.current = null;
        setRecordingPreview(null);
        setTorchEnabled(false);
        setTorchSupported(false);
        setNotice('Камера отключилась. Закрой окно и открой видеокружок заново.');
      }
    } finally {
      setCameraBusy(false);
    }
  }

  async function toggleCircleTorch() {
    const track = recordStreamRef.current?.getVideoTracks()[0];
    if (!track) return;
    let capabilities: (MediaTrackCapabilities & { torch?: boolean }) | undefined;
    try {
      capabilities = track.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean }) | undefined;
    } catch {
      capabilities = undefined;
    }
    if (!capabilities?.torch) {
      setTorchSupported(false);
      setNotice('Фонарик не поддерживается этой камерой. Попробуй заднюю камеру.');
      return;
    }
    const next = !torchEnabled;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as unknown as MediaTrackConstraintSet],
      });
      setTorchEnabled(next);
    } catch (error) {
      console.warn('Torch toggle failed', error);
      setNotice('Не удалось переключить фонарик. Камера может не поддерживать эту функцию.');
    }
  }

  function discardCircleReview() {
    const review = circleReview;
    if (review) URL.revokeObjectURL(review.url);
    circleReviewVideoRef.current?.pause();
    setCircleReview(null);
    setCircleReviewPlaying(false);
    setCircleReviewMuted(true);
  }

  function toggleCircleReviewPlayback() {
    const video = circleReviewVideoRef.current;
    if (!video) return;
    if (video.paused) void video.play().catch(() => setNotice('Не удалось воспроизвести предпросмотр.'));
    else video.pause();
  }

  function toggleCircleReviewMuted() {
    const video = circleReviewVideoRef.current;
    const next = !circleReviewMuted;
    setCircleReviewMuted(next);
    if (video) {
      video.muted = next;
      if (!next && video.paused) void video.play().catch(() => setCircleReviewMuted(true));
    }
  }

  async function sendCircleReview() {
    const review = circleReview;
    if (!review || uploadBusy) return;
    setUploadBusy(true);
    setNotice('Подготавливаю видеокружок…');
    try {
      const poster = await createVideoPoster(review.blob);
      const sent = await uploadAndSendMedia(
        review.blob,
        'circle',
        review.name,
        review.duration,
        poster,
        review.conversationId,
      );
      if (sent) {
        discardCircleReview();
        recordTargetConversationRef.current = null;
      }
    } catch (error) {
      console.error('ZENX circle preparation failed', error);
      setNotice(error instanceof Error ? error.message : 'Не удалось подготовить видеокружок. Попробуй ещё раз.');
    } finally {
      setUploadBusy(false);
    }
  }

  function closeCircleCamera() {
    if (recordingKind === 'circle' && mediaRecorderRef.current?.state === 'recording') {
      cancelRecordingRef.current = true;
      mediaRecorderRef.current.stop();
      return;
    }
    recordStreamRef.current?.getTracks().forEach(track => track.stop());
    recordStreamRef.current = null;
    recordTargetConversationRef.current = null;
    setRecordingPreview(null);
    setTorchEnabled(false);
    setTorchSupported(false);
  }

  function cancelRecording() {
    if (mediaRecorderRef.current?.state === 'recording') {
      cancelRecordingRef.current = true;
      mediaRecorderRef.current.stop();
      return;
    }
    if (recordingPreview) closeCircleCamera();
  }

  function recorderOptions(kind: 'voice' | 'circle'): MediaRecorderOptions {
    // Prefer WebM on Android Chromium/WebView: it is the most consistently
    // supported recording + playback path there. Fall back to MP4 where needed.
    const mimeCandidates = kind === 'voice'
      ? ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']
      : ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4'];
    let mimeType: string | undefined;
    if (typeof MediaRecorder.isTypeSupported === 'function') {
      mimeType = mimeCandidates.find(type => {
        try { return MediaRecorder.isTypeSupported(type); } catch { return false; }
      });
    }
    return {
      ...(mimeType ? { mimeType } : {}),
      ...(kind === 'circle'
        ? { videoBitsPerSecond: 1_400_000, audioBitsPerSecond: 96_000 }
        : { audioBitsPerSecond: 64_000 }),
    };
  }

  function startCircleRecording() {
    const stream = recordStreamRef.current;
    const targetId = recordTargetConversationRef.current;
    if (!stream || !targetId || !stream.getVideoTracks().length) {
      setNotice('Камера закрылась. Открой предпросмотр ещё раз.');
      closeCircleCamera();
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      setNotice('Запись видео не поддерживается этим устройством.');
      return;
    }
    try {
      const recorder = new MediaRecorder(stream, recorderOptions('circle'));
      mediaRecorderRef.current = recorder;
      recordChunksRef.current = [];
      recordStartedAtRef.current = Date.now();
      cancelRecordingRef.current = false;
      recorder.ondataavailable = event => {
        if (event.data.size) recordChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const duration = Date.now() - recordStartedAtRef.current;
        const mime = recorder.mimeType || 'video/webm';
        const blob = new Blob(recordChunksRef.current, { type: mime });
        const extension = mime.toLowerCase().includes('mp4') ? 'mp4' : 'webm';
        const name = `video-circle.${extension}`;
        recordStreamRef.current?.getTracks().forEach(track => track.stop());
        recordStreamRef.current = null;
        mediaRecorderRef.current = null;
        setRecordingPreview(null);
        setRecordingKind(null);
        setTorchEnabled(false);
        setTorchSupported(false);
        if (recordingTimerRef.current !== null) window.clearTimeout(recordingTimerRef.current);
        recordingTimerRef.current = null;
        if (blob.size && !cancelRecordingRef.current && duration >= 600) {
          setCircleReview({
            blob,
            url: URL.createObjectURL(blob),
            duration,
            name,
            conversationId: targetId,
          });
          setCircleReviewMuted(true);
          setNotice('Проверь видеокружок: можно отправить или перезаписать.');
        } else if (cancelRecordingRef.current) {
          setNotice('Запись отменена.');
          recordTargetConversationRef.current = null;
        } else {
          setNotice('Запись слишком короткая или пустая. Попробуй ещё раз.');
          recordTargetConversationRef.current = null;
        }
      };
      recorder.onerror = () => {
        cancelRecordingRef.current = true;
        setNotice('Запись прервалась. Попробуй ещё раз.');
        if (recorder.state === 'recording') recorder.stop();
      };
      recorder.start(500);
      setRecordingSeconds(0);
      setRecordingKind('circle');
      recordingTimerRef.current = window.setTimeout(() => {
        if (mediaRecorderRef.current?.state === 'recording') mediaRecorderRef.current.stop();
      }, 60_000);
    } catch (error) {
      console.error('ZENX circle recorder failed', error);
      setNotice(error instanceof Error ? error.message : 'Не удалось начать запись видео.');
    }
  }

  async function toggleRecording(kind: 'voice' | 'circle') {
    if (kind === 'circle') {
      if (recordingKind === 'circle' && mediaRecorderRef.current?.state === 'recording') {
        mediaRecorderRef.current.stop();
        return;
      }
      if (circleReview) {
        setNotice('Сначала отправь или перезапиши текущий видеокружок.');
        return;
      }
      if (!recordingPreview) await openCircleCamera();
      return;
    }
    if (circleReview) {
      setNotice('Сначала отправь или перезапиши текущий видеокружок.');
      return;
    }
    if (recordingKind) {
      if (recordingKind === kind && mediaRecorderRef.current?.state === 'recording') mediaRecorderRef.current.stop();
      else if (recordingKind !== kind) setNotice('Сначала заверши текущую запись.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setNotice('Запись недоступна в этом браузере или требуется разрешение на микрофон.');
      return;
    }
    const targetId = current?.id;
    if (!targetId) {
      setNotice('Сначала открой чат, куда нужно отправить голосовое.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      recordStreamRef.current = stream;
      recordTargetConversationRef.current = targetId;
      const recorder = new MediaRecorder(stream, recorderOptions('voice'));
      mediaRecorderRef.current = recorder;
      recordChunksRef.current = [];
      recordStartedAtRef.current = Date.now();
      cancelRecordingRef.current = false;
      recorder.ondataavailable = event => {
        if (event.data.size) recordChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const duration = Date.now() - recordStartedAtRef.current;
        const mime = recorder.mimeType || 'audio/webm';
        const blob = new Blob(recordChunksRef.current, { type: mime });
        const extension = mime.toLowerCase().includes('mp4') ? 'm4a' : mime.toLowerCase().includes('ogg') ? 'ogg' : 'webm';
        const name = `voice-message.${extension}`;
        recordStreamRef.current?.getTracks().forEach(track => track.stop());
        recordStreamRef.current = null;
        mediaRecorderRef.current = null;
        setRecordingKind(null);
        if (recordingTimerRef.current !== null) window.clearTimeout(recordingTimerRef.current);
        recordingTimerRef.current = null;
        const destinationId = recordTargetConversationRef.current ?? targetId;
        recordTargetConversationRef.current = null;
        if (blob.size && !cancelRecordingRef.current && duration >= 600) {
          void uploadAndSendMedia(blob, 'voice', name, duration, null, destinationId);
        } else if (cancelRecordingRef.current) {
          setNotice('Запись отменена.');
        } else {
          setNotice('Голосовое получилось пустым. Попробуй ещё раз.');
        }
      };
      recorder.onerror = () => {
        cancelRecordingRef.current = true;
        setNotice('Запись прервалась. Попробуй ещё раз.');
        if (recorder.state === 'recording') recorder.stop();
      };
      recorder.start(500);
      setRecordingSeconds(0);
      setRecordingKind('voice');
      recordingTimerRef.current = window.setTimeout(() => {
        if (mediaRecorderRef.current?.state === 'recording') mediaRecorderRef.current.stop();
      }, 300_000);
    } catch (error) {
      console.error('ZENX voice recorder failed', error);
      recordStreamRef.current?.getTracks().forEach(track => track.stop());
      recordStreamRef.current = null;
      mediaRecorderRef.current = null;
      recordTargetConversationRef.current = null;
      setRecordingKind(null);
      setNotice(error instanceof Error ? error.message : 'Не удалось получить доступ к микрофону.');
    }
  }

  async function toggleReaction(message: Message, emoji: string) {
    if (!supabase || !session?.user.id) return;
    const key = `${message.id}:${emoji}`;
    if (reactionBusyKey) return;
    setReactionBusyKey(key);
    const existing = messageReactions.find(item => item.message_id === message.id && item.user_id === session.user.id && item.emoji === emoji);
    if (existing) {
      const { error } = await supabase.from('message_reactions').delete().eq('id', existing.id).eq('user_id', session.user.id);
      if (error) setNotice(error.message); else setMessageReactions(items => items.filter(item => item.id !== existing.id));
    } else {
      const { data, error } = await supabase.from('message_reactions').insert({ message_id: message.id, conversation_id: message.conversation_id, user_id: session.user.id, emoji }).select('id,message_id,conversation_id,user_id,emoji').single();
      if (error) setNotice(error.message);
      else setMessageReactions(items => [...items.filter(item => !(item.message_id === message.id && item.user_id === session.user.id && item.emoji === emoji)), data as MessageReaction]);
    }
    setReactionBusyKey(null);
  }
  function notifyTyping(value: string) {
    const client = supabase;
    const userId = session?.user.id;
    if (!client || !userId || !current || !shareTypingStatus) return;
    const channel = typingChannelRef.current;
    if (!channel) return;
    void channel.send({ type: 'broadcast', event: 'typing', payload: { user_id: userId, is_typing: Boolean(value.trim()) } });
    if (typingTimeoutRef.current !== null) window.clearTimeout(typingTimeoutRef.current);
    if (value.trim()) typingTimeoutRef.current = window.setTimeout(() => {
      void channel.send({ type: 'broadcast', event: 'typing', payload: { user_id: userId, is_typing: false } });
      typingTimeoutRef.current = null;
    }, 1800);
  }

  function appendEmoji(emoji: string) {
    setDraft(value => value + emoji);
    setEmojiPickerOpen(false);
  }


  async function forwardMessageToChat(target: Chat) {
    const message = forwardingMessage;
    const client = supabase;
    const userId = session?.user.id;
    if (!message || !client || !userId || forwardBusy) return;
    setForwardBusy(true);
    const uploadedPaths: string[] = [];
    try {
      let body = message.body;
      const media = parseMediaBody(message.body);
      if (media) {
        const source = await client.storage.from('chat-media').createSignedUrl(media.path, 600);
        if (source.error || !source.data?.signedUrl) throw new Error('Исходное вложение недоступно.');
        const response = await fetch(source.data.signedUrl);
        if (!response.ok) throw new Error('Не удалось загрузить исходное вложение.');
        const blob = await response.blob();
        if (!blob.size || blob.size > 50 * 1024 * 1024) throw new Error('Размер вложения превышает 50 МБ.');

        const uniqueId = typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const safeName = media.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100) || 'forwarded-media';
        const destinationPath = `${target.id}/${userId}/${uniqueId}-${safeName}`;
        const upload = await client.storage.from('chat-media').upload(destinationPath, blob, { contentType: media.mime, upsert: false });
        if (upload.error) throw new Error(upload.error.message);
        uploadedPaths.push(destinationPath);

        const forwardedMedia: typeof media = { ...media, path: destinationPath, size: blob.size };
        delete forwardedMedia.poster_path;
        if (media.poster_path) {
          const posterSource = await client.storage.from('chat-media').createSignedUrl(media.poster_path, 600);
          if (!posterSource.error && posterSource.data?.signedUrl) {
            const posterResponse = await fetch(posterSource.data.signedUrl);
            if (posterResponse.ok) {
              const posterBlob = await posterResponse.blob();
              if (posterBlob.size > 0 && posterBlob.size <= 2 * 1024 * 1024) {
                const posterPath = `${target.id}/${userId}/${uniqueId}-poster.jpg`;
                const posterUpload = await client.storage.from('chat-media').upload(posterPath, posterBlob, { contentType: 'image/jpeg', upsert: false });
                if (!posterUpload.error) {
                  uploadedPaths.push(posterPath);
                  forwardedMedia.poster_path = posterPath;
                }
              }
            }
          }
        }
        body = MEDIA_PREFIX + JSON.stringify(forwardedMedia);
      }

      const originalChat = chats.find(chat => chat.id === message.conversation_id);
      const originalSender = originalChat?.members.find(member => member.id === message.sender_id);
      const authorName = message.sender_id === userId
        ? (profile?.display_name ?? 'Вы')
        : (originalSender?.display_name ?? 'Участник');
      const { data, error } = await client.from('messages')
        .insert({
          conversation_id: target.id,
          sender_id: userId,
          body,
          forwarded_from_name: authorName,
        })
        .select('id,conversation_id,sender_id,body,created_at,reply_to_message_id,forwarded_from_name')
        .single();
      if (error) throw new Error(error.message);
      notifyNewMessage(data as Message);

      setChats(existing => existing.map(chat => chat.id === target.id && !chat.messages.some(item => item.id === data.id)
        ? { ...chat, messages: [...chat.messages, data as Message] }
        : chat));
      setForwardingMessage(null);
      setActiveId(target.id);
      setActiveTab('chats');
      setMobileChat(true);
      setNotice('Сообщение переслано.');
    } catch (error) {
      if (uploadedPaths.length) await client.storage.from('chat-media').remove(uploadedPaths);
      setNotice(error instanceof Error ? error.message : 'Не удалось переслать сообщение.');
    } finally {
      setForwardBusy(false);
    }
  }

  async function sendMessage(event?: React.FormEvent) {
    event?.preventDefault();
    const body = draft.trim();
    const chat = current;
    const client = supabase;
    const user = session?.user;
    if (!body || !chat || !client || !user || sendingMessageRef.current) return;

    sendingMessageRef.current = true;
    const draftKey = `zenx-chat-draft:${user.id}:${chat.id}`;
    setDraft('');
    try { localStorage.removeItem(draftKey); } catch { /* Draft is still cleared in memory. */ }

    try {
      const { data, error } = await client.from('messages')
        .insert({
          conversation_id: chat.id,
          sender_id: user.id,
          body,
          reply_to_message_id: replyTarget?.id ?? null,
        })
        .select('id,conversation_id,sender_id,body,created_at,reply_to_message_id,forwarded_from_name')
        .single();

      if (error) throw error;
      if (!data) throw new Error('Сервер не подтвердил отправку сообщения.');
      notifyNewMessage(data as Message);

      setReplyTarget(null);
      setChats(existing => {
        const exists = existing.some(item => item.id === chat.id);
        return exists
          ? existing.map(item => item.id === chat.id && !item.messages.some(message => message.id === data.id)
            ? { ...item, messages: [...item.messages, data as Message] }
            : item)
          : existing;
      });
      if (!chats.some(item => item.id === chat.id)) void loadChats();
      if (soundEnabled) playUiSound('message');
    } catch (error) {
      setDraft(body);
      try { localStorage.setItem(draftKey, body); } catch { /* Keep the draft in React state. */ }
      console.error('ZENX message send failed:', error);
      setNotice(error instanceof Error ? error.message : 'Не удалось отправить сообщение. Текст восстановлен в поле ввода.');
    } finally {
      sendingMessageRef.current = false;
    }
  }

  const filteredContacts = useMemo(() => {
    const normalized = contactsQuery.trim().toLocaleLowerCase();
    if (!normalized) return people;
    return people.filter(person => (person.display_name + ' ' + person.username).toLocaleLowerCase().includes(normalized));
  }, [people, contactsQuery]);
  const unreadTotal = useMemo(() => Object.values(unreadCounts).reduce((total, count) => total + count, 0), [unreadCounts]);

  if (!isSupabaseConfigured) return <div className="auth-screen"><div className="auth-card"><div className="auth-brand"><Sparkles size={30}/></div><div className="eyebrow">ZENX TECHNOLOGIES</div><h1>ZENX MESSENGER</h1><p>Хмарне підключення ще не налаштоване. Перевір змінні середовища збірки.</p></div></div>;
  if (!authReady) return <div className="auth-screen"><LoaderCircle className="spin"/></div>;
  if (recoveryMode && session) return <div className="auth-screen">
    <div className="auth-glow auth-glow-one"/><div className="auth-glow auth-glow-two"/>
    <motion.form initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} className="auth-card" onSubmit={updateAccountPassword}>
      <div className="auth-brand"><LockKeyhole size={29}/></div>
      <div className="eyebrow">ZENX TECHNOLOGIES · ACCOUNT RECOVERY</div>
      <h1>Створи новий пароль</h1>
      <p className="auth-subtitle">Введи новий пароль. Він має містити щонайменше 10 символів.</p>
      <label className="auth-field"><span>Новий пароль</span><div className="auth-input-wrap"><LockKeyhole size={17}/><input type={showPassword ? 'text' : 'password'} value={newPassword} onChange={event => setNewPassword(event.target.value)} placeholder="Не менше 10 символів" minLength={10} required autoComplete="new-password"/><button type="button" className="password-toggle" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? 'Сховати пароль' : 'Показати пароль'}>{showPassword ? <EyeOff size={17}/> : <Eye size={17}/>}</button></div></label>
      {notice && <div className="auth-notice" role="status" aria-live="polite">{notice}</div>}
      <button className="auth-submit" disabled={authBusy || newPassword.length < 10}>{authBusy ? <><LoaderCircle className="spin" size={17}/> Зачекай…</> : <>Зберегти новий пароль <ArrowRight size={17}/></>}</button>
      <button type="button" className="auth-switch" onClick={signOut}>Скасувати та повернутися до входу</button>
      <div className="auth-foot"><ShieldCheck size={14}/> Захищене з’єднання · ZENX MESSENGER</div>
    </motion.form>
  </div>;
  if (!session) return <div className="auth-screen">
    <div className="auth-glow auth-glow-one"/><div className="auth-glow auth-glow-two"/>
    <motion.form initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} className="auth-card" onSubmit={authenticate}>
      <div className="auth-brand"><Sparkles size={31}/></div>
      <div className="eyebrow">ZENX TECHNOLOGIES · PRIVATE NETWORK</div>
      <h1>{confirmationPending ? 'Перевір пошту' : authMode === 'login' ? 'Раді бачити знову' : 'Створи свій акаунт'}</h1>
      <p className="auth-subtitle">{confirmationPending ? 'Залишився один крок — підтвердити адресу електронної пошти.' : authMode === 'login' ? 'Увійди, щоб продовжити спілкування.' : 'Приєднуйся до ZENX та спілкуйся без зайвого.'}</p>
      {confirmationPending ? <div className="confirmation-panel"><div className="confirmation-icon"><Mail size={22}/></div><b>Лист уже в дорозі</b><span>{email}</span><p>Відкрий лист від Supabase та натисни посилання підтвердження. Якщо листа немає, перевір «Спам».</p>{notice && <div className="auth-notice" role="status" aria-live="polite">{notice}</div>}<button type="button" className="auth-submit" disabled={authBusy} onClick={resendConfirmation}>{authBusy ? 'Надсилаємо…' : 'Надіслати лист повторно'}</button><button type="button" className="auth-switch" onClick={() => { setConfirmationPending(false); setAuthMode('login'); setNotice(''); }}>Повернутися до входу</button></div>
      : <>
        {authMode === 'signup' && <label className="auth-field"><span>Ім’я в ZENX</span><div className="auth-input-wrap"><UserRound size={17}/><input value={displayName} onChange={e => setDisplayName(e.target.value)} placeholder="Як до тебе звертатися?" maxLength={60} autoComplete="name"/></div></label>}
        <label className="auth-field"><span>Електронна пошта</span><div className="auth-input-wrap"><Mail size={17}/><input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" required autoComplete="email"/></div></label>
        <label className="auth-field"><span>Пароль</span><div className="auth-input-wrap"><LockKeyhole size={17}/><input type={showPassword ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} placeholder={authMode === 'signup' ? 'Не менше 10 символів' : 'Пароль акаунта'} minLength={authMode === 'signup' ? 10 : 6} required autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}/><button type="button" className="password-toggle" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? 'Сховати пароль' : 'Показати пароль'}>{showPassword ? <EyeOff size={17}/> : <Eye size={17}/>}</button></div></label>
        {authMode === 'login' && <button type="button" className="forgot-link" onClick={resetPassword}>Забув пароль?</button>}
        {notice && <div className="auth-notice" role="status">{notice}</div>}
        <button className="auth-submit" disabled={authBusy}>{authBusy ? <><LoaderCircle className="spin" size={17}/> Зачекай…</> : <>{authMode === 'login' ? 'Увійти в ZENX' : 'Створити акаунт'} <ArrowRight size={17}/></>}</button>
        <div className="auth-divider"><span>АБО</span></div>
        <button type="button" className="auth-switch" onClick={() => { setAuthMode(authMode === 'login' ? 'signup' : 'login'); setNotice(''); setConfirmationPending(false); }}>{authMode === 'login' ? 'Новий у ZENX? Створити акаунт' : 'Вже маєш акаунт? Увійти'}</button>
      </>}
      <div className="auth-foot"><ShieldCheck size={14}/> Захищене з’єднання · ZENX MESSENGER</div>
    </motion.form>
  </div>;

  return <div className={`shell design-v2 theme-${theme} font-${messageFont} wallpaper-${chatWallpaper} ${reducedMotion ? "reduced-motion" : ""} ${compactMode ? "compact-mode" : ""} ${activeTab === 'chats' && mobileChat ? 'mobile-chat' : ''}`}>
    <input ref={avatarInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/avif" hidden onChange={uploadAvatar}/>
    <aside className="rail"><div className="brand"><Sparkles size={25}/></div><div className="rail-bottom"><button className="rail-btn" onClick={signOut} title="Вийти"><LogOut/></button><UserAvatar className="profile-mini" name={profile?.display_name ?? session.user.email ?? 'Z'} avatarUrl={currentAvatarUrl}/></div></aside>
    {activeTab === 'chats' && <section className={`sidebar ${mobileChat ? 'hide-mobile' : ''}`}>
      <header className="side-head"><div><div className="eyebrow">ZENX MESSENGER</div><h1>Чаты</h1></div><div className="side-head-actions"><button className="icon-btn" onClick={() => void openGroupCreator()} aria-label="Создать группу" title="Создать группу"><Users size={17}/></button><button className="icon-btn" onClick={openPeople} aria-label="Контакты" title="Найти контакт"><Plus size={19}/></button></div></header>
      <div className="search"><Search size={17}/><input placeholder="Пошук чатів…" value={query} onChange={e => { setQuery(e.target.value); setSearchActive(false); }} onKeyDown={e => { if (e.key === 'Enter') void searchAllMessages(); }}/>{query && <button className="search-clear" onClick={() => { setQuery(''); setSearchActive(false); setSearchResults([]); }} aria-label="Очистити пошук"><X size={14}/></button>}<button type="button" className="search-submit" onClick={() => void searchAllMessages()} disabled={searchBusy || query.trim().length < 2} aria-label="Искать сообщения" title="Искать сообщения">{searchBusy ? <LoaderCircle size={15} className="spin"/> : <Search size={15}/>}</button></div>
      <div className="chat-filter-tabs" role="group" aria-label="Фильтр чатов"><button className={!showArchivedChats && !pinnedOnly && activeFolderId === 'all' ? 'active' : ''} onClick={() => {setShowArchivedChats(false);setPinnedOnly(false);setActiveFolderId('all');}}>Все <span>{filtered.filter(chat => !archivedChatIds.includes(chat.id)).length}</span></button><button className={!showArchivedChats && pinnedOnly ? 'active' : ''} onClick={() => {setShowArchivedChats(false);setPinnedOnly(true);setActiveFolderId('all');}}><Pin size={12}/> Закреплённые <span>{pinnedChatIds.filter(id => filtered.some(chat => chat.id === id) && !archivedChatIds.includes(id)).length}</span></button><button className={showArchivedChats ? 'active' : ''} onClick={() => {setShowArchivedChats(true);setPinnedOnly(false);}}><Archive size={12}/> Архив <span>{archivedChatIds.filter(id => filtered.some(chat => chat.id === id)).length}</span></button></div>
      {!showArchivedChats && <div className="chat-folder-strip"><button className={activeFolderId === 'none' ? 'active' : ''} onClick={() => {setActiveFolderId('none');setPinnedOnly(false);}}>Без папки</button>{chatFolders.map(folder => <span className="chat-folder-chip-wrap" key={folder.id}><button className={activeFolderId === folder.id ? 'active' : ''} style={{'--folder-color':folder.color} as React.CSSProperties} onClick={() => {setActiveFolderId(folder.id);setPinnedOnly(false);}}>{folder.name}</button><button className="chat-folder-delete" title={`Удалить папку ${folder.name}`} aria-label={`Удалить папку ${folder.name}`} onClick={() => deleteChatFolder(folder.id)}><X size={11}/></button></span>)}<button className="chat-folder-add" onClick={createChatFolder}><Plus size={12}/> Папка</button></div>}
      {searchActive && <div className="message-search-results">
        <div className="message-search-heading"><b>Результаты поиска</b><span>{searchBusy ? 'Ищем…' : searchResults.length + ' найдено'}</span></div>
        {!searchBusy && !searchResults.length && <div className="empty-state">Ничего не найдено. Попробуй другое слово.</div>}
        {searchResults.map(message => { const chat = chats.find(item => item.id === message.conversation_id); return <button type="button" className="message-search-result" key={message.id} onClick={() => openSearchResult(message)}><span className="message-search-chat">{chat ? chatName(chat) : 'Чат'} · {message.sender_id === session.user.id ? 'Ты' : 'Собеседник'}</span><span className="message-search-body">{chatPreview(message.body)}</span><time>{timeLabel(message.created_at)}</time></button>; })}
      </div>}<div className="chat-list" style={{ display: searchActive ? 'none' : undefined }}>{favoriteChat && (!query || chatName(favoriteChat).toLowerCase().includes(query.toLowerCase()) || chatPreview(favoriteChat.messages.at(-1)?.body).toLowerCase().includes(query.toLowerCase())) && <div className={`chat-row-wrap saved-chat-row ${activeId === favoriteChat.id ? 'is-pinned' : ''}`}><motion.button layout whileTap={{ scale: .985 }} className={`chat-row ${activeId === favoriteChat.id ? 'chosen' : ''}`} onClick={() => { setActiveId(favoriteChat.id); setActiveTab('chats'); setMobileChat(true); }}><div className="avatar saved-avatar"><BookmarkCheck size={20}/></div><div className="chat-meta"><div className="chat-top"><b>Избранное</b><time>{timeLabel(favoriteChat.messages.at(-1)?.created_at)}</time></div><div className="chat-bottom"><span>{favoriteChat.messages.length ? chatPreview(favoriteChat.messages.at(-1)?.body) : 'Сообщения самому себе'}</span></div></div></motion.button></div>}{visibleChats.map(chat => <div className={`chat-row-wrap ${pinnedChatIds.includes(chat.id) ? 'is-pinned' : ''}${(unreadCounts[chat.id] ?? 0) > 0 ? ' has-unread' : ''}`} key={chat.id}><motion.button layout whileTap={{ scale: .985 }} className={`chat-row ${activeId === chat.id ? 'chosen' : ''}`} onClick={() => { setActiveId(chat.id); setMobileChat(true); }}>
        <UserAvatar className="avatar" name={chatName(chat)} avatarUrl={chatAvatarUrl(chat)}/><div className="chat-meta"><div className="chat-top"><b>{chatName(chat)}</b>{pinnedChatIds.includes(chat.id) && <Pin size={12} className="chat-pinned-mark"/>}<time>{timeLabel(chat.messages.at(-1)?.created_at ?? chat.created_at)}</time></div><div className="chat-bottom"><span>{showMessagePreviews ? chatPreview(chat.messages.at(-1)?.body) : chat.messages.length ? 'Новое сообщение' : 'Начни разговор'}</span>{(unreadCounts[chat.id] ?? 0) > 0 && <span className="chat-unread-badge" aria-label={`Непрочитанных сообщений: ${unreadCounts[chat.id]}`}>{(unreadCounts[chat.id] ?? 0) > 99 ? '99+' : unreadCounts[chat.id]}</span>}</div></div>
      </motion.button><div className="chat-row-actions"><button className="chat-pin-button" type="button" aria-label={pinnedChatIds.includes(chat.id) ? 'Відкріпити чат' : 'Закріпити чат'} title={pinnedChatIds.includes(chat.id) ? 'Відкріпити чат' : 'Закріпити чат'} aria-pressed={pinnedChatIds.includes(chat.id)} onClick={() => togglePinnedChat(chat.id)}>{pinnedChatIds.includes(chat.id) ? <PinOff size={15}/> : <Pin size={15}/>}</button><button className="chat-archive-button" type="button" aria-label={archivedChatIds.includes(chat.id) ? 'Вернуть из архива' : 'Архивировать чат'} title={archivedChatIds.includes(chat.id) ? 'Вернуть из архива' : 'Архивировать чат'} onClick={() => toggleArchivedChat(chat.id)}>{archivedChatIds.includes(chat.id) ? <ArchiveRestore size={15}/> : <Archive size={15}/>}</button>{!showArchivedChats && <select className="chat-folder-select" aria-label={`Папка чата ${chatName(chat)}`} title="Переместить в папку" value={chatFolderMap[chat.id] || 'none'} onChange={event => assignChatFolder(chat.id,event.target.value)}><option value="none">Без папки</option>{chatFolders.map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}</select>}</div></div>)}
      {!visibleChats.length && <div className="empty-state">{busy ? 'Завантаження чатів…' : showArchivedChats ? 'Архів порожній. Архівовані чати з’являться тут.' : pinnedOnly ? 'Закріплених чатів поки немає.' : 'Поки немає чатів. Натисни +, щоб знайти людей.'}</div>}</div>
      <div className="sidebar-footer"><div className="secure"><span className="pulse"/> Підключено до Supabase</div><span>ZENX MESSENGER <b>2.1.0</b></span></div>
    </section>}
    {activeTab === 'chats' ? <main className={`conversation ${mobileChat ? 'show-mobile' : ''}`}>
      {current ? <>
        <header className="chat-header"><button className="back icon-btn" onClick={() => setMobileChat(false)}><ArrowLeft/></button>{current.kind === 'saved' ? <div className="avatar small saved-avatar"><BookmarkCheck size={19}/></div> : <UserAvatar className="avatar small" name={chatName(current)} avatarUrl={chatAvatarUrl(current)}/>}<div className="person"><b>{chatName(current)}</b><span className={peerOnline ? 'presence-label online' : 'presence-label'}>{current.kind === 'saved' ? 'Твій особистий простір' : current.kind === 'direct' ? showTypingStatus && peerTyping ? 'Друкує повідомлення…' : peerOnline ? 'У мережі' : 'Не в мережі' : current.members.length + ' участников'}</span></div><div className="header-actions">{current.kind !== 'saved' && <button className="icon-btn" onClick={() => { setChatSearchOpen(value => !value); setChatSearchQuery(''); }} aria-label="Поиск в чате" title="Поиск в чате"><Search size={17}/></button>}{current.kind === 'direct' && <><button className="icon-btn" onClick={() => void call.startCall(false)} aria-label="Аудіодзвінок" title="Аудіодзвінок"><Phone size={18}/></button><button className="icon-btn" onClick={() => void call.startCall(true)} aria-label="Відеодзвінок" title="Відеодзвінок"><Video size={18}/></button><button className="icon-btn gift-action" onClick={() => {setGiftStoreTab('shop');setActiveTab('gifts');}} aria-label="Подарувати"><Gift/></button></>}{current.kind === 'group' ? <button className="icon-btn" onClick={openGroupManagement} aria-label="Управление группой" title="Управление группой"><Users/></button> : current.kind === 'direct' && <button className="icon-btn" onClick={openPeople} aria-label="Контакты"><Users/></button>}</div></header>
        <div className="messages" ref={messagesScrollRef}><div className="date-pill">{current.kind === 'saved' ? 'ЛИЧНЫЙ ЧАТ · ТОЛЬКО ТЫ' : 'ZENX MESSENGER'}</div>{chatSearchOpen && current.kind !== 'saved' && <div className="chat-local-search"><Search size={15}/><input autoFocus value={chatSearchQuery} onChange={event => setChatSearchQuery(event.target.value)} placeholder="Поиск в этом чате…" aria-label="Поиск по сообщениям открытого чата"/><span>{chatSearchQuery.trim() ? `${currentMessages.length} / ${current.messages.length}` : `${current.messages.length} сообщений`}</span><button type="button" onClick={() => { setChatSearchQuery(''); setChatSearchOpen(false); }} aria-label="Закрыть поиск"><X size={14}/></button></div>}{pinnedMessages.length > 0 && pinnedMessages[0].message && <button type="button" className="pinned-message-banner" onClick={() => openPinnedMessage(pinnedMessages[0])}><span className="pinned-message-icon"><Pin size={14}/></span><span className="pinned-message-copy"><b>Закреплённое сообщение</b><small>{chatPreview(pinnedMessages[0].message?.body)}</small></span><ChevronRight size={15}/></button>}{realtimeStatus !== 'connected' && <div className={`connection-notice ${realtimeStatus}`} role="status"><span className="connection-dot"/>{realtimeStatus === 'disconnected' ? 'Соединение потеряно · переподключаемся…' : 'Подключение к чату…'}</div>}{historyHasMore[current.id] && <button type="button" className="load-older-messages" onClick={() => void loadOlderMessages()} disabled={historyBusyId === current.id}>{historyBusyId === current.id ? <><LoaderCircle size={14} className="spin"/> Загружаем историю…</> : 'Показать более ранние сообщения'}</button>}<AnimatePresence initial={false}>{currentMessages.map(message => <motion.div id={`message-${message.id}`} key={message.id} initial={reducedMotion ? false : { opacity: 0, y: 12, scale: 0.985 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={reducedMotion ? undefined : { opacity: 0, y: -5, scale: 0.99 }} transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34 }} className={`message-line ${message.sender_id === session.user.id ? 'mine' : ''} ${jumpMessageId === message.id ? 'saved-message-highlight' : ''}`}><div className="bubble">
            {message.forwarded_from_name && <div className="forwarded-label"><Forward size={12}/><span>Переслано от <b>{message.forwarded_from_name}</b></span></div>}
            {message.reply_to_message_id && (() => { const target = current.messages.find(item => item.id === message.reply_to_message_id) ?? chats.flatMap(chat => chat.messages).find(item => item.id === message.reply_to_message_id); return <button type="button" className="reply-preview" onClick={() => { if (!target) return; if (current.kind === 'saved') setActiveId(target.conversation_id); setJumpMessageId(target.id); }}><Reply size={13}/><span><b>Ответ на сообщение</b>{target ? chatPreview(target.body) : 'Исходное сообщение недоступно'}</span></button>; })()}
            {editingMessageId === message.id ? <form className="message-edit-form" onSubmit={saveEditedMessage}><input autoFocus value={editingMessageBody} onChange={e => setEditingMessageBody(e.target.value)} maxLength={10000}/><div className="message-edit-actions"><button type="submit" disabled={messageActionBusy || !editingMessageBody.trim()} aria-label="Зберегти"><Check size={14}/></button><button type="button" onClick={() => {setEditingMessageId(null);setEditingMessageBody('');}} aria-label="Скасувати"><X size={14}/></button></div></form> : <>{(() => { const gift = parseGiftMessage(message.body); if (!gift) return <MediaMessage body={message.body}/>; const item = giftCatalog.find(entry => entry.code === gift.gift_code) ?? {code:gift.gift_code,title:gift.gift_title,emoji:'🎁',price:0}; return <div className="gift-message-card"><div className="gift-message-sheen"/><div className="gift-message-art"><GiftVisual item={item} reducedMotion={reducedMotion}/></div><div className="gift-message-copy"><span className="gift-message-kicker">ZENX GIFT · ПОДАРОК</span><b>{gift.gift_title}</b>{gift.note && <p>{gift.note}</p>}</div><span className="gift-message-spark">✦</span></div>; })()}<div className="message-tools">{canManagePinnedMessages && <button type="button" disabled={pinBusyMessageId === message.id} onClick={() => void togglePinnedMessage(message)} aria-label={pinnedMessages.some(pin => pin.message_id === message.id) ? 'Открепить сообщение' : 'Закрепить сообщение'} title={pinnedMessages.some(pin => pin.message_id === message.id) ? 'Открепить сообщение' : 'Закрепить сообщение'}>{pinnedMessages.some(pin => pin.message_id === message.id) ? <PinOff size={13}/> : <Pin size={13}/>}</button>}<button type="button" onClick={() => setForwardingMessage(message)} aria-label="Переслать" title="Переслать"><Forward size={13}/></button><button type="button" disabled={favoriteBusyId === message.id} onClick={() => void toggleFavorite(message)} aria-label={savedMessages.some(saved => saved.message_id === message.id) ? 'Прибрати з обраного' : 'Зберегти в обране'} title={savedMessages.some(saved => saved.message_id === message.id) ? 'Прибрати з обраного' : 'Зберегти в обране'}>{savedMessages.some(saved => saved.message_id === message.id) ? <BookmarkCheck size={13}/> : <Bookmark size={13}/>}</button><button type="button" onClick={() => setReplyTarget(message)} aria-label="Ответить" title="Ответить"><Reply size={13}/></button>{message.sender_id === session.user.id && !message.body.startsWith('ZENX_GIFT:') && <><button type="button" disabled={messageActionBusy} onClick={() => {setEditingMessageId(message.id);setEditingMessageBody(message.body);}} aria-label="Редагувати"><Pencil size={12}/></button><button type="button" disabled={messageActionBusy} onClick={() => void deleteMessage(message.id)} aria-label="Видалити"><Trash2 size={12}/></button></>}</div></>}
            <div className="message-reactions">{REACTION_CHOICES.filter(emoji => messageReactions.some(item => item.message_id === message.id && item.emoji === emoji)).map(emoji => { const count = messageReactions.filter(item => item.message_id === message.id && item.emoji === emoji).length; const mine = messageReactions.some(item => item.message_id === message.id && item.user_id === session.user.id && item.emoji === emoji); return <button key={emoji} type="button" className={mine ? 'reaction-chip mine' : 'reaction-chip'} disabled={reactionBusyKey !== null} onClick={() => void toggleReaction(message, emoji)}><span>{emoji}</span><small>{count}</small></button>; })}<button type="button" className="reaction-add" aria-label="Добавить реакцию" title="Добавить реакцию" onClick={() => setReactionPickerFor(reactionPickerFor === message.id ? null : message.id)}><SmilePlus size={14}/></button>{reactionPickerFor === message.id && <div className="reaction-picker">{REACTION_CHOICES.map(emoji => <button key={emoji} type="button" disabled={reactionBusyKey !== null} onClick={() => { setReactionPickerFor(null); void toggleReaction(message, emoji); }}>{emoji}</button>)}</div>}</div>
            {<div className="msg-time">{showTimestamps && timeLabel(message.created_at)} {message.sender_id === session.user.id && <span className={messageReads.some(read => read.message_id === message.id && read.user_id !== session.user.id) ? 'message-read-status read' : 'message-read-status'} title={messageReads.some(read => read.message_id === message.id && read.user_id !== session.user.id) ? 'Прочитано' : 'Отправлено'}>{messageReads.some(read => read.message_id === message.id && read.user_id !== session.user.id) ? '✓✓' : '✓'}</span>}</div>}
          </div></motion.div>)}</AnimatePresence>{!currentMessages.length && <div className="empty-state">{chatSearchQuery.trim() ? 'Совпадений не найдено в загруженных сообщениях этого чата.' : current.kind === 'saved' ? 'Зберігай важливі повідомлення — вони з’являтимуться тут.' : 'Це початок вашої розмови. Напиши перше повідомлення.'}</div>}</div><div className="composer-wrap">
          {circleReview && <section className="circle-review-panel circle-review-overlay" role="dialog" aria-modal="true" aria-label="Предпросмотр видеокружка">
            <div className="circle-review-heading"><span>Проверь видеокружок</span><small>{String(Math.floor(circleReview.duration / 60000)).padStart(2, '0')}:{String(Math.floor(circleReview.duration / 1000) % 60).padStart(2, '0')}</small></div>
            <div className="circle-review-stage circle-review-stage-large">
              <video ref={circleReviewVideoRef} src={circleReview.url} className="circle-review-video" playsInline muted={circleReviewMuted} onPlay={() => setCircleReviewPlaying(true)} onPause={() => setCircleReviewPlaying(false)} onEnded={() => setCircleReviewPlaying(false)} onClick={toggleCircleReviewPlayback}/>
              <button type="button" className="circle-review-play" onClick={toggleCircleReviewPlayback} aria-label={circleReviewPlaying ? 'Пауза предпросмотра' : 'Воспроизвести предпросмотр'}>{circleReviewPlaying ? <Pause size={22} fill="currentColor"/> : <Play size={24} fill="currentColor"/>}</button>
              <button type="button" className="circle-review-volume" onClick={toggleCircleReviewMuted} aria-label={circleReviewMuted ? 'Включить звук' : 'Выключить звук'}>{circleReviewMuted ? <VolumeX size={17}/> : <Volume2 size={17}/>}</button>
            </div>
            <div className="circle-review-destination">Отправка в выбранный чат</div>
            <div className="circle-review-actions circle-review-actions-large">
              <button type="button" className="circle-review-retake" onClick={() => { discardCircleReview(); void openCircleCamera(); }} disabled={uploadBusy}><RotateCcw size={17}/> Перезаписать</button>
              <button type="button" className="circle-review-send" onClick={() => void sendCircleReview()} disabled={uploadBusy}><Send size={17}/> {uploadBusy ? 'Отправляем…' : 'Отправить'}</button>
            </div>
          </section>}
          {recordingPreview && <section className="circle-camera-modal" role="dialog" aria-modal="true" aria-label="Камера видеокружка">
            <div className="circle-camera-topbar">
              <button type="button" className="circle-camera-close" onClick={closeCircleCamera} aria-label="Закрыть камеру"><X size={20}/></button>
              <div className="circle-camera-title"><b>Видеокружок</b><span>{cameraFacing === 'user' ? 'Фронтальная камера' : 'Основная камера'}</span></div>
              <span className="circle-camera-clock">{recordingKind === 'circle' ? `REC · ${String(Math.floor(recordingSeconds / 60)).padStart(2, '0')}:${String(recordingSeconds % 60).padStart(2, '0')}` : 'До 60 секунд'}</span>
            </div>
            <div className="circle-camera-center">
              <div className={`circle-camera-orb ${recordingKind === 'circle' ? 'is-recording' : ''}`}>
                <video ref={circleCameraVideoRef} className="circle-camera-live-video" playsInline muted/>
                {recordingKind === 'circle' && <span className="circle-camera-rec"><i/> REC</span>}
              </div>
              <p>{recordingKind === 'circle' ? 'Запись идёт. Нажми кнопку, чтобы закончить.' : 'Проверь кадр. Изображение не зеркалится.'}</p>
            </div>
            <div className="circle-camera-controls">
              <button type="button" className="circle-camera-tool" onClick={() => void switchCircleCamera()} disabled={cameraBusy || recordingKind === 'circle'} title={recordingKind === 'circle' ? 'Останови запись для смены камеры' : 'Переключить камеру'}>
                <RotateCcw size={19}/><span>Камера</span>
              </button>
              <button type="button" className={torchEnabled ? 'circle-camera-tool active' : 'circle-camera-tool'} onClick={() => void toggleCircleTorch()} disabled={!torchSupported || cameraBusy} title={torchSupported ? 'Фонарик' : 'Фонарик не поддерживается этой камерой'}>
                <Zap size={19}/><span>Фонарик</span>
              </button>
              <button type="button" className={recordingKind === 'circle' ? 'circle-camera-record is-recording' : 'circle-camera-record'} onClick={() => recordingKind === 'circle' ? mediaRecorderRef.current?.stop() : startCircleRecording()} disabled={cameraBusy || uploadBusy}>
                {recordingKind === 'circle' ? <StopCircle size={24}/> : <Camera size={24}/>}
                <span>{recordingKind === 'circle' ? 'Завершить' : 'Записать'}</span>
              </button>
            </div>
            <div className="circle-camera-footnote">{torchSupported ? (torchEnabled ? 'Фонарик включён' : 'Фонарик доступен') : 'Фонарик зависит от камеры телефона'} · {cameraBusy ? 'Переключение…' : 'Камера готова'}</div>
          </section>}
          {recordingKind === 'voice' && <div className="recording-banner"><span className="recording-dot"/> Запись голосового… <strong className="recording-clock">{String(Math.floor(recordingSeconds / 60)).padStart(2, '0')}:{String(recordingSeconds % 60).padStart(2, '0')}</strong><div className="recording-actions"><button type="button" className="recording-cancel" onClick={cancelRecording}>Отмена</button><button type="button" onClick={() => mediaRecorderRef.current?.stop()}><StopCircle size={15}/> Отправить</button></div></div>}
          <input ref={fileInputRef} type="file" hidden multiple onChange={handleFileSelected} />
          {replyTarget && <div className="reply-composer"><Reply size={16}/><div><b>Ответ на сообщение</b><span>{chatPreview(replyTarget.body)}</span></div><button type="button" onClick={() => setReplyTarget(null)} aria-label="Отменить ответ"><X size={15}/></button></div>}<form className="composer" onSubmit={sendMessage}><div className="composer-emoji-wrap"><button type="button" className="compose-icon" onClick={() => setEmojiPickerOpen(value => !value)} aria-label="Открыть эмодзи" title="Эмодзи"><SmilePlus size={18}/></button>{emojiPickerOpen && <div className="composer-emoji-picker">{CHAT_EMOJIS.map(emoji => <button type="button" key={emoji} onClick={() => appendEmoji(emoji)}>{emoji}</button>)}</div>}</div>
            <button type="button" className="compose-icon" disabled={uploadBusy || Boolean(recordingKind)} onClick={() => fileInputRef.current?.click()} aria-label="Прикріпити файл" title="Фото, відео або файл"><Paperclip size={18}/></button>
            <input value={draft} onChange={e => { const value = e.target.value; setDraft(value); if (current && session?.user.id) localStorage.setItem(`zenx-chat-draft:${session.user.id}:${current.id}`, value); notifyTyping(value); }} onKeyDown={event => { if (enterToSend && event.key === 'Enter') { event.preventDefault(); void sendMessage(); } }} placeholder={uploadBusy ? 'Завантаження вкладення…' : 'Написати повідомлення…'} maxLength={10000}/>
            <button type="button" className={recordingKind === 'voice' ? 'compose-icon recording-active' : 'compose-icon'} disabled={uploadBusy} onClick={() => void toggleRecording('voice')} aria-label="Голосове повідомлення" title="Голосове повідомлення">{recordingKind === 'voice' ? <StopCircle size={18}/> : <Mic size={18}/>}</button>
            <button type="button" className={recordingKind === 'circle' ? 'compose-icon recording-active' : 'compose-icon'} disabled={uploadBusy} onClick={() => void toggleRecording('circle')} aria-label="Відеокружок" title="Відеокружок">{recordingKind === 'circle' ? <StopCircle size={18}/> : <Camera size={18}/>}</button>
            <button className="send" disabled={!draft.trim() || uploadBusy}><Send size={17}/></button>
          </form>
          <div className="hint"><ShieldCheck size={12}/> Приватні вкладення · голосовые · видеосообщения · Supabase Storage</div>
        </div>
        {call.status !== 'idle' && <div className="call-overlay"><section className="call-panel">
          {call.videoEnabled ? <div className="call-videos"><video ref={remoteCallVideoRef} autoPlay playsInline/><video ref={localCallVideoRef} autoPlay muted playsInline/></div> : <div className="call-avatar"><Phone size={30}/></div>}
          {!call.videoEnabled && <audio ref={remoteCallAudioRef} autoPlay/>}
          <div className="call-status-copy"><b>{call.status === 'incoming' ? 'Вхідний дзвінок' : call.status === 'calling' ? 'Вызов…' : call.status === 'connected' ? 'З’єднано' : call.status === 'connecting' ? 'Підключення…' : 'Дзвінок завершено'}</b><span>{chatName(current)} · {call.videoEnabled ? 'Відеодзвінок' : 'Аудіодзвінок'}{call.status === 'connected' ? ` · ${String(Math.floor(callSeconds / 60)).padStart(2, '0')}:${String(callSeconds % 60).padStart(2, '0')}` : ''}</span>{call.errorMessage && <small className="call-error-message" role="status">{call.errorMessage}</small>}</div>
          <div className="call-controls">{call.status === 'incoming' ? <><button className="call-accept" onClick={() => void call.acceptCall()}><Phone size={17}/> Прийняти</button><button className="call-reject" onClick={() => void call.endCall(true)}><PhoneOff size={17}/> Відхилити</button></> : <>{call.status !== 'ended' && <><button className="call-toggle" onClick={call.toggleMute}>{call.muted ? <MicOff size={16}/> : <Mic size={16}/>} {call.muted ? 'Увімкнути звук' : 'Вимкнути звук'}</button>{call.videoEnabled && <button className="call-toggle" onClick={call.toggleCamera}>{call.cameraOff ? <VideoOff size={16}/> : <Camera size={16}/>} {call.cameraOff ? 'Увімкнути камеру' : 'Вимкнути камеру'}</button>}</>}<button className="call-reject" onClick={() => void call.endCall()}><PhoneOff size={17}/> {call.status === 'ended' ? 'Закрити' : 'Завершити'}</button></>}</div>
        </section></div>}
      </> : <div className="welcome"><div className="auth-brand"><Sparkles size={36}/></div><h2>ZENX MESSENGER</h2><p>Обери чат або знайди контакт, щоб почати спілкування.</p><button className="auth-submit" onClick={openPeople}>Знайти людей</button></div>}
      {notice && <div className="toast" role="status">{notice}<button onClick={() => setNotice('')}>×</button></div>}
    </main> : activeTab === 'contacts' ? <main className="tab-screen contacts-screen">
      <header className="tab-heading contacts-heading">
        <div className="contacts-heading-copy"><div className="eyebrow">ZENX NETWORK</div><h1>Контакты</h1><p>Люди и последние звонки в одном месте.</p></div>
        <div className="contacts-heading-actions">
          <button type="button" className="icon-btn" onClick={() => document.getElementById('zenx-contact-search')?.focus()} aria-label="Поиск контактов"><Search size={19}/></button>
          <button type="button" className="icon-btn" onClick={() => void openGroupCreator()} aria-label="Создать группу"><Users size={19}/></button>
        </div>
      </header>
      <div className="contacts-quick-actions">
        <button type="button" onClick={() => void inviteFriends()}>
          <span className="contact-quick-icon invite"><UserRound size={21}/><Plus size={12}/></span>
          <span><b>Пригласить друзей</b><small>Поделиться ссылкой ZENX</small></span><ChevronRight size={17}/>
        </button>
        <button type="button" onClick={() => document.getElementById('recent-calls')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
          <span className="contact-quick-icon calls"><Phone size={21}/></span>
          <span><b>Недавние вызовы</b><small>{recentCalls.length ? 'Последние ' + Math.min(recentCalls.length, 6) + ' звонков' : 'История звонков пока пуста'}</small></span><ChevronRight size={17}/>
        </button>
      </div>
      <div className="tab-search contacts-search">
        <Search size={17}/>
        <input id="zenx-contact-search" placeholder="Поиск по имени или ZENX ID…" value={contactsQuery} onChange={event => setContactsQuery(event.target.value)} />
        {contactsQuery && <button type="button" className="contacts-search-clear" onClick={() => setContactsQuery('')} aria-label="Очистить поиск"><X size={15}/></button>}
      </div>
      <div className="contacts-section-title"><span>Пользователи ZENX</span><strong>{filteredContacts.length}</strong></div>
      <div className="contacts-grid">
        {filteredContacts.map(person => <div className="contact-card" key={person.id}>
          <UserAvatar className="avatar" name={person.display_name} avatarUrl={person.avatar_url}/>
          <div className="contact-copy"><b>{person.display_name}</b><span>@{person.username}</span></div>
          <button type="button" onClick={() => startChat(person)}>Написать</button>
        </div>)}
        {!filteredContacts.length && <div className="contact-empty-state">
          <span className="contact-empty-icon"><Users size={23}/></span>
          <b>{people.length ? 'Ничего не найдено' : 'Пока нет контактов'}</b>
          <span>{people.length ? 'Попробуй другое имя или ZENX ID.' : 'Новые пользователи появятся здесь после регистрации.'}</span>
          {contactsQuery && <button type="button" onClick={() => setContactsQuery('')}>Очистить поиск</button>}
        </div>}
      </div>
      <section id="recent-calls" className="recent-calls-section">
        <div className="contacts-section-title"><span>Недавние вызовы</span><strong>{recentCalls.length}</strong></div>
        {recentCalls.slice(0, 6).map(item => <button type="button" className="recent-call-row" key={item.id} onClick={() => { setActiveId(item.conversation_id); setActiveTab('chats'); setMobileChat(true); }}>
          <span className={'recent-call-icon ' + item.direction}>{item.video ? <Video size={18}/> : <Phone size={18}/>}</span>
          <span className="recent-call-copy"><b>{item.contact_name}</b><small>{item.direction === 'incoming' ? 'Входящий' : 'Исходящий'} · {item.video ? 'видеозвонок' : 'аудиозвонок'}</small></span>
          <time>{new Date(item.created_at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}</time>
        </button>)}
        {!recentCalls.length && <div className="recent-calls-empty">Здесь появятся входящие и исходящие звонки.</div>}
      </section>
    </main> : activeTab === 'settings' ? <main className="tab-screen settings-screen">
      <header className="tab-heading settings-heading"><div className="eyebrow"><SlidersHorizontal size={12}/> ZENX CONTROL CENTER</div><h1>Настройки</h1><p>Внешний вид, поведение чатов и приватность.</p><div className="settings-heading-meta"><span><span className="pulse"/> Параметры сохраняются на этом устройстве</span><b>ZENX 2.1</b></div></header>
      <section className="settings-section settings-account-card"><div className="settings-title"><UserRound size={18}/><div><b>Аккаунт и аватар</b><span>Фото, которое видят собеседники</span></div></div><div className="settings-avatar-row"><button type="button" className="settings-avatar-preview" onClick={() => avatarInputRef.current?.click()} disabled={avatarBusy} aria-label="Изменить фотографию профиля"><UserAvatar className="settings-avatar-large" name={profile?.display_name ?? session.user.email ?? 'Z'} avatarUrl={currentAvatarUrl}/><span className="settings-avatar-camera"><Camera size={14}/></span></button><div className="settings-avatar-copy"><b>{profile?.display_name ?? 'Профиль ZENX'}</b><span>@{profile?.username ?? 'загрузка'}</span><small>{avatarBusy ? 'Загружаю фотографию…' : currentAvatarUrl ? 'Эта фотография показывается в чатах и контактах' : 'Пока используются инициалы'}</small></div><button type="button" className="settings-avatar-change" onClick={() => avatarInputRef.current?.click()} disabled={avatarBusy}>{avatarBusy ? 'Загрузка…' : currentAvatarUrl ? 'Заменить' : 'Добавить фото'}</button></div></section>
      <section className="settings-section"><div className="settings-title"><Palette size={18}/><div><b>Внешний вид</b><span>Тема и читаемость сообщений</span></div></div><div className="theme-grid">
        <button className={`theme-card glass-preview ${theme === 'glass' ? 'active' : ''}`} onClick={() => setTheme('glass')}><span className="theme-swatch"><i/><i/><i/></span><b>Liquid Glass</b><small>Полупрозрачный интерфейс</small>{theme === 'glass' && <Check size={16}/>}</button>
        <button className={`theme-card midnight-preview ${theme === 'midnight' ? 'active' : ''}`} onClick={() => setTheme('midnight')}><span className="theme-swatch"><i/><i/><i/></span><b>Midnight</b><small>Глубокий синий</small>{theme === 'midnight' && <Check size={16}/>}</button>
        <button className={`theme-card dark-preview ${theme === 'dark' ? 'active' : ''}`} onClick={() => setTheme('dark')}><span className="theme-swatch"><i/><i/><i/></span><b>Classic Dark</b><small>Строгий тёмный</small>{theme === 'dark' && <Check size={16}/>}</button>
        <button className={`theme-card light-preview ${theme === 'light' ? 'active' : ''}`} onClick={() => setTheme('light')}><span className="theme-swatch"><i/><i/><i/></span><b>Light</b><small>Светлая тема</small>{theme === 'light' && <Check size={16}/>}</button>
      </div><div className="settings-row settings-select-row"><span><Palette size={15}/> Обои в чатах</span><select value={chatWallpaper} onChange={event => setChatWallpaper(event.target.value as 'graphite' | 'midnight' | 'blue' | 'plum')}><option value="graphite">Графитовые</option><option value="midnight">Ночная тьма</option><option value="blue">Тёмно-синие</option><option value="plum">Сливовые</option></select></div><div className="settings-row settings-select-row"><span><MessageCircle size={15}/> Размер текста сообщений</span><select value={messageFont} onChange={event => changeMessageFont(event.target.value as 'small' | 'normal' | 'large')}><option value="small">Маленький</option><option value="normal">Стандартный</option><option value="large">Крупный</option></select></div></section>
      <section className="settings-section"><div className="settings-title"><Bell size={18}/><div><b>Push-уведомления и звук</b><span>Фоновая доставка через Android FCM или Web Push</span></div></div><div className="settings-row"><span><Bell size={15}/> Push на этом устройстве</span><button type="button" className={`toggle-switch ${notificationsEnabled ? 'on' : ''}`} role="switch" aria-checked={notificationsEnabled} onClick={() => void toggleNotifications()}><i/></button></div><div className="settings-row"><span><Sparkles size={15}/> Звуки интерфейса</span><button type="button" className={`toggle-switch ${soundEnabled ? 'on' : ''}`} role="switch" aria-checked={soundEnabled} onClick={toggleSound}><i/></button></div><div className="settings-row settings-permission-row"><span>Разрешение уведомлений</span><strong>{typeof Notification === 'undefined' ? (isNativeAndroidPlatform() ? 'Android' : 'Недоступно') : Notification.permission === 'granted' ? 'Разрешено' : Notification.permission === 'denied' ? 'Запрещено' : 'Не запрашивалось'}</strong></div><div className="settings-row settings-permission-row"><span>Подписка устройства</span><strong>{pushSubscriptionActive ? 'Сохранена' : notificationsEnabled ? 'Проверяем' : 'Не подключена'}</strong></div><p className="settings-note">{isNativeAndroidPlatform() ? (isNativePushBuildConfigured() ? pushSubscriptionActive ? 'FCM-токен Android сохранён в аккаунте. Серверная отправка включится после добавления FCM service account в Supabase Secrets.' : 'Подключи FCM переключателем выше. Firebase-конфигурация уже включена в эту Android-сборку.' : 'FCM пока не включён в APK. Добавь FIREBASE_GOOGLE_SERVICES_JSON_BASE64 в GitHub Secrets и пересобери приложение.') : pushSubscriptionActive ? 'Web Push-подписка сохранена. Для отправки нужны VAPID-секреты в Supabase. Тексты сообщений не передаются в Push.' : VAPID_PUBLIC_KEY ? 'Подключи Web Push переключателем выше. Нужны HTTPS, поддержка Push API и разрешение браузера.' : 'Для Web Push добавь VITE_VAPID_PUBLIC_KEY в настройки сборки; приватные VAPID-ключи хранятся только в Supabase.'}</p></section>
      <section className="settings-section"><div className="settings-title"><MessageCircle size={18}/><div><b>Поведение чатов</b><span>Отправка и отображение сообщений</span></div></div><div className="settings-row"><span>Отправлять сообщение клавишей Enter</span><button type="button" className={`toggle-switch ${enterToSend ? 'on' : ''}`} role="switch" aria-checked={enterToSend} onClick={toggleEnterToSend}><i/></button></div><div className="settings-row"><span>Показывать текст последних сообщений</span><button type="button" className={`toggle-switch ${showMessagePreviews ? 'on' : ''}`} role="switch" aria-checked={showMessagePreviews} onClick={toggleMessagePreviews}><i/></button></div><div className="settings-row"><span>Показывать время сообщений</span><button type="button" className={`toggle-switch ${showTimestamps ? 'on' : ''}`} role="switch" aria-checked={showTimestamps} onClick={toggleTimestamps}><i/></button></div></section>
      <section className="settings-section"><div className="settings-title"><ShieldCheck size={18}/><div><b>Приватность и статус</b><span>Что видят другие участники</span></div></div><div className="settings-row"><span>Показывать другим, что ты в сети</span><button type="button" className={`toggle-switch ${showOnlineStatus ? 'on' : ''}`} role="switch" aria-checked={showOnlineStatus} onClick={toggleOnlineStatus}><i/></button></div><div className="settings-row"><span>Показывать чужой статус «Печатает…»</span><button type="button" className={`toggle-switch ${showTypingStatus ? 'on' : ''}`} role="switch" aria-checked={showTypingStatus} onClick={toggleTypingStatus}><i/></button></div><div className="settings-row"><span>Отправлять свой статус набора</span><button type="button" className={`toggle-switch ${shareTypingStatus ? 'on' : ''}`} role="switch" aria-checked={shareTypingStatus} onClick={toggleShareTypingStatus}><i/></button></div><div className="settings-note">Настройки независимы: скрыв свой онлайн или набор текста, ты всё равно можешь видеть статусы собеседников.</div></section>
      <section className="settings-section"><div className="settings-title"><Smartphone size={18}/><div><b>Устройства с Push-доступом</b><span>Управляй Android-устройствами, связанными с аккаунтом</span></div></div>{pushDevices.length ? pushDevices.map(device => <div className="settings-row push-device-row" key={device.id}><span><Smartphone size={15}/><span><b>{device.device_name}</b><small>{device.platform.toUpperCase()} · {new Date(device.updated_at).toLocaleDateString('ru-RU')}</small></span></span><button type="button" className="settings-session-button" onClick={() => void revokePushDevice(device)} disabled={pushDeviceBusyId === device.id}>{pushDeviceBusyId === device.id ? 'Отзываю…' : localStorage.getItem('zenx-fcm-token') === device.token ? 'Это устройство · Отключить' : 'Отозвать'}</button></div>) : <p className="settings-note">Здесь появятся Android-устройства после подключения Firebase Cloud Messaging.</p>}</section>
      <section className="settings-section"><div className="settings-title"><ShieldCheck size={18}/><div><b>Безопасность аккаунта</b><span>Управление доступом к текущей учётной записи</span></div></div><div className="settings-row"><span>Текущий аккаунт</span><strong>{session.user.email}</strong></div><button type="button" className="settings-session-button" onClick={() => void signOutOtherSessions()} disabled={sessionActionBusy}>{sessionActionBusy ? <><LoaderCircle size={15} className="spin"/> Завершаю сеансы…</> : <><ShieldCheck size={15}/> Завершить остальные сеансы</>}</button><p className="settings-note">Текущий телефон останется подключённым. Остальные активные сеансы аккаунта будут завершены через Supabase Auth.</p></section>
      <section className="settings-section"><div className="settings-title"><SlidersHorizontal size={18}/><div><b>Комфорт и доступность</b><span>Подстрой приложение под устройство</span></div></div><div className="settings-row"><span><Moon size={15}/> Уменьшить анимации</span><button type="button" className={`toggle-switch ${reducedMotion ? 'on' : ''}`} role="switch" aria-checked={reducedMotion} onClick={toggleReducedMotion}><i/></button></div><div className="settings-row"><span><MessageCircle size={15}/> Компактный список чатов</span><button type="button" className={`toggle-switch ${compactMode ? 'on' : ''}`} role="switch" aria-checked={compactMode} onClick={toggleCompactMode}><i/></button></div><div className="settings-row"><span><Lock size={15}/> Синхронизация сообщений</span><strong>Supabase Realtime</strong></div><div className="settings-row"><span><Info size={15}/> Версия приложения</span><strong>2.1.0</strong></div><button type="button" className="settings-reset-button" onClick={resetPreferences}>Сбросить настройки приложения</button></section>
    </main> : activeTab === 'gifts' ? <motion.main className="tab-screen gifts-screen" initial={reducedMotion ? false : {opacity:0,y:18,scale:.99}} animate={{opacity:1,y:0,scale:1}} transition={{duration:.38,ease:[.22,1,.36,1]}}>
      <header className="tab-heading gifts-heading"><div className="eyebrow"><Sparkles size={13}/> ZENX COLLECTIBLES</div><h1>Подарунки</h1><p>Колекційні 3D-предмети, якими можна ділитися в чатах.</p></header>
      <section className="gift-hub-hero"><div><span className="gift-hub-kicker">ТВІЙ БАЛАНС</span><strong>{walletCoins ?? '—'} <small>ZENX Coins</small></strong><p>Монети використовуються для придбання подарунків.</p></div><div className="gift-coin-orb">✦</div></section>
      <div className="gift-hub-tabs"><button className={giftStoreTab === 'shop' ? 'active' : ''} onClick={() => {setGiftStoreTab('shop');setSelectedGift(null);}}><Sparkles size={15}/> Каталог</button><button className={giftStoreTab === 'inventory' ? 'active' : ''} onClick={() => {setGiftStoreTab('inventory');setSelectedGift(null);}}><Bookmark size={15}/> Моя колекція <i>{giftInventory.reduce((sum,item)=>sum+item.quantity,0)}</i></button></div>
      {walletCoins === null && <p className="gift-unavailable">Баланс недоступен. Перевір підключення до Supabase та таблицю гаманця.</p>}
      {giftStoreTab === 'shop' ? <><div className="gift-section-title"><div><b>Колекція ZENX</b><span>{giftCatalog.length} унікальних предметів</span></div><span>Обери подарунок для перегляду</span></div><div className="gift-shop-tools"><label className="gift-search"><Search size={15}/><input value={giftSearch} onChange={e=>setGiftSearch(e.target.value)} placeholder="Знайти подарунок…"/>{giftSearch && <button onClick={()=>setGiftSearch('')} aria-label="Очистить поиск">×</button>}</label><select value={giftSort} onChange={e=>setGiftSort(e.target.value as 'featured'|'price-low'|'price-high')} aria-label="Сортування подарунків"><option value="featured">Рекомендовані</option><option value="price-low">Спочатку дешевші</option><option value="price-high">Спочатку дорожчі</option></select></div><div className="gift-rarity-filters" aria-label="Фільтр за рідкістю"><button className={giftRarityFilter==='all'?'active':''} onClick={() => setGiftRarityFilter('all')}>Усі <i>{giftCatalog.length}</i></button><button className={giftRarityFilter==='common'?'active':''} onClick={() => setGiftRarityFilter('common')}>Звичайні</button><button className={giftRarityFilter==='rare'?'active':''} onClick={() => setGiftRarityFilter('rare')}>Рідкісні</button><button className={giftRarityFilter==='epic'?'active':''} onClick={() => setGiftRarityFilter('epic')}>Епічні</button><button className={giftRarityFilter==='legendary'?'active':''} onClick={() => setGiftRarityFilter('legendary')}>Легендарні</button></div><div className="gift-hub-grid">{visibleGiftCatalog.map((item,index) => <motion.button layout initial={reducedMotion ? false : {opacity:0,y:22,scale:.94,rotateX:8}} animate={{opacity:1,y:0,scale:1,rotateX:0}} transition={{duration:.42,delay:Math.min(index*.055,.3),ease:[.22,1,.36,1]}} whileHover={reducedMotion ? undefined : {y:-5,scale:1.025,rotateX:-2,rotateY:2}} whileTap={{scale:.96}} key={item.code} className="gift-hub-card" onClick={() => setSelectedGift(item)}><div className="gift-hub-art"><div className="gift-art-glow"/><GiftVisual item={item} reducedMotion={reducedMotion}/><span className={'gift-rarity rarity-' + getGiftRarity(item).key}>{getGiftRarity(item).label}</span></div><div className="gift-hub-card-copy"><b>{item.title}</b><span>{item.price} <i>✦</i> coins</span></div><div className="gift-hub-card-foot">Детальніше <ArrowRight size={13}/></div></motion.button>)}{!visibleGiftCatalog.length && <div className="gift-hub-empty"><div>✧</div><b>Поки немає подарунків цієї рідкості</b><span>Спробуй іншу категорію, щоб побачити доступні предмети.</span><button onClick={() => setGiftRarityFilter('all')}>Показати всі подарунки <ArrowRight size={14}/></button></div>}</div></> : <><div className="gift-section-title"><div><b>Твоя колекція</b><span>{ownedGiftKinds} з {giftCatalog.length} видів зібрано</span></div><span>{giftCollectionProgress}% колекції</span></div><div className="gift-collection-progress"><i style={{width:giftCollectionProgress+'%'}}/></div><div className="gift-hub-grid inventory">{giftInventory.map(entry => {const item=giftCatalog.find(g=>g.code===entry.gift_code);return item?<div className="gift-hub-card owned" key={entry.gift_code}><div className="gift-hub-art"><div className="gift-art-glow"/><GiftVisual item={item} reducedMotion={reducedMotion}/><span className={'gift-rarity rarity-' + getGiftRarity(item).key}>{getGiftRarity(item).label} · ×{entry.quantity}</span></div><div className="gift-hub-card-copy"><b>{item.title}</b><span>Кількість: {entry.quantity}</span></div>{current && current.kind!=='saved' && <button className="gift-send-button" disabled={giftBusy} onClick={() => void sendGift(item)}>{giftBusy?'Надсилаємо…':'Надіслати в цей чат'} <Send size={14}/></button>}</div>:null;})}{!giftInventory.length && <div className="gift-hub-empty"><div>✧</div><b>Колекція поки порожня</b><span>Відкрий каталог, обери 3D-подарунок і додай його до колекції.</span><button onClick={() => setGiftStoreTab('shop')}>Відкрити каталог <ArrowRight size={14}/></button></div>}</div></>}
    </motion.main> : <main className="tab-screen profile-screen"><header className="tab-heading"><div className="eyebrow">ZENX ACCOUNT</div><h1>Профіль</h1><p>Твій обліковий запис ZENX.</p></header><div className="profile-card profile-card-premium"><div className="profile-cover"><span className="profile-cover-mark">ZENX</span><span className="profile-cover-orbit"/></div><div className="profile-identity"><div className="profile-avatar-stack"><UserAvatar className="profile-large" name={profile?.display_name ?? session.user.email ?? 'Z'} avatarUrl={currentAvatarUrl}/><span className="profile-avatar-online"/><button type="button" className="profile-avatar-upload" onClick={() => avatarInputRef.current?.click()} disabled={avatarBusy} aria-label="Изменить фото профиля" title={avatarBusy ? 'Загрузка фото…' : 'Изменить фото профиля'}><Camera size={13}/></button></div><div className="profile-identity-copy"><h2>{profile?.display_name ?? 'Завантаження профілю…'}</h2><span>@{profile?.username ?? '...'}</span></div><button type="button" className="profile-copy-id" onClick={() => void copyZenxId()} title="Скопировать ZENX ID" aria-label="Скопировать ZENX ID"><Copy size={16}/></button></div><span className="profile-email">{session.user.email}</span><div className="profile-avatar-meta">{avatarBusy ? "Загрузка фото…" : currentAvatarUrl ? "Фото профиля установлено" : "Добавь фото профиля"}</div><p className="profile-bio">{profile?.bio || 'Здесь пока нет описания. Добавь несколько слов о себе.'}</p><div className="profile-status profile-status-select"><span className="pulse"/><select aria-label="Статус профиля" value={profileStatus} onChange={e => changeProfileStatus(e.target.value)}><option>На связи</option><option>Занят</option><option>Не беспокоить</option><option>Невидимый</option></select></div><div className="profile-card-footer"><span><ShieldCheck size={14}/> Аккаунт ZENX</span><span>Участник сети</span></div></div><section className="settings-section profile-progress"><div className="settings-title"><Sparkles size={18}/><div><b>Готовность профиля</b><span>Заполни основные данные, чтобы профиль выглядел завершённым</span></div></div><div className="profile-progress-track"><i style={{width:`${[Boolean(profile?.display_name),Boolean(profile?.username),Boolean(profile?.bio),Boolean(profile?.avatar_url)].filter(Boolean).length*25}%`}}/></div><div className="profile-progress-meta"><b>{[Boolean(profile?.display_name),Boolean(profile?.username),Boolean(profile?.bio),Boolean(profile?.avatar_url)].filter(Boolean).length*25}%</b><span>Имя · ZENX ID · Описание · Аватар</span></div></section><section className="settings-section gift-wallet"><div className="settings-title"><Gift size={18}/><div><b>Подарунки ZENX</b><span>Даруй враження у приватних чатах</span></div></div><div className="gift-wallet-stats"><div><strong>{walletCoins ?? "—"}</strong><span>ZENX Coins</span></div><div><strong>{receivedGifts}</strong><span>Отримано подарунків</span></div></div><p>На старті кожного акаунта нараховується 100 безкоштовних монет. Вони не мають грошової вартості.</p><button className="gift-open-collection" onClick={() => {setGiftStoreTab("inventory");setActiveTab("gifts");}}>Відкрити мою колекцію <ChevronRight size={16}/></button><button className="gift-open-collection secondary" onClick={() => {setGiftStoreTab("shop");setActiveTab("gifts");}}>Перейти до магазину <Gift size={16}/></button></section><form className="settings-section profile-edit" onSubmit={saveProfile}><div className="settings-title"><UserRound size={18}/><div><b>Редагувати профіль</b><span>Ім’я та унікальний ZENX ID</span></div></div><label className="auth-field"><span>Відображуване ім’я</span><div className="auth-input-wrap"><input value={profileName} onChange={e => setProfileName(e.target.value)} maxLength={60} placeholder="Твоє ім’я"/></div></label><label className="auth-field"><span>ZENX ID</span><div className="auth-input-wrap"><span className="username-prefix">@</span><input value={profileUsername} onChange={e => setProfileUsername(e.target.value)} maxLength={24} placeholder="username"/></div></label><label className="auth-field"><span>Опис профілю · до 160 символів</span><div className="profile-bio-wrap"><textarea value={profileBio} onChange={e => setProfileBio(e.target.value)} maxLength={160} rows={3} placeholder="Напиши кілька слів про себе…"/><small>{profileBio.length}/160</small></div></label><button className="profile-save" disabled={profileBusy || !profile}>{profileBusy ? 'Зберігаємо…' : 'Зберегти зміни'}</button></form><section className="settings-section"><div className="settings-row"><span><Lock size={16}/> Захист облікового запису</span><strong>Supabase Auth · PKCE</strong></div><div className="settings-row"><span>Доступ до чатів</span><strong>RLS · лише учасники</strong></div><div className="settings-row"><span>Файли</span><strong>Приватні · посилання на 10 хв.</strong></div><div className="settings-row"><span>Наскрізне шифрування (E2EE)</span><strong>Ще не реалізовано</strong></div><button className="logout-row" onClick={signOut}><LogOut size={17}/> Вийти з акаунта <ChevronRight size={17}/></button></section></main>}
    <aside className="details"><div className="detail-top"><span>ОБЛІКОВИЙ ЗАПИС</span><button className="icon-btn" onClick={() => setActiveTab('profile')}><UserCircle size={17}/></button></div><UserAvatar className="detail-avatar" name={profile?.display_name ?? session.user.email ?? 'Z'} avatarUrl={currentAvatarUrl}/><h2>{session.user.email}</h2><p>ZENX ID · {session.user.id.slice(0, 8)}</p><div className="online-label">● Авторизовано</div><div className="detail-section"><b>Безпека</b><div className="info-item"><span>Сесія</span><strong>Активна</strong></div><div className="info-item"><span>Сховище</span><strong>Supabase</strong></div></div><div className="detail-card"><ShieldCheck size={18}/><div><b>Контроль доступу</b><span>RLS · приватні вкладення</span></div></div></aside>
    <nav className="bottom-nav" aria-label="Основная навигация">
      <button aria-label="Чаты" className={activeTab === 'chats' ? 'active' : ''} onClick={() => {setActiveTab('chats');setMobileChat(false);}}><MessageCircle size={20}/><span>Чаты</span>{unreadTotal > 0 && <i className="nav-unread-count">{unreadTotal > 99 ? '99+' : unreadTotal}</i>}</button>
      <button aria-label="Контакты" className={activeTab === 'contacts' ? 'active' : ''} onClick={() => {void openPeople();setMobileChat(false);}}><Users size={20}/><span>Контакты</span></button>
      <button aria-label="Подарки" className={activeTab === 'gifts' ? 'active' : ''} onClick={() => {setActiveTab('gifts');setMobileChat(false);}}><Gift size={20}/><span>Подарки</span></button>
      <button aria-label="Настройки" className={activeTab === 'settings' ? 'active' : ''} onClick={() => {setActiveTab('settings');setMobileChat(false);}}><Settings size={20}/><span>Настройки</span></button>
      <button aria-label="Профиль" className={activeTab === 'profile' ? 'active' : ''} onClick={() => {setActiveTab('profile');setMobileChat(false);}}><UserCircle size={20}/><span>Профиль</span></button>
    </nav>
    <AnimatePresence>{selectedGift && <motion.div className="modal-backdrop gift-detail-backdrop" onClick={() => setSelectedGift(null)} initial={{opacity:0,backdropFilter:'blur(0px)'}} animate={{opacity:1,backdropFilter:'blur(12px)'}} exit={{opacity:0,backdropFilter:'blur(0px)'}}><motion.section className="gift-detail-modal" onClick={e => e.stopPropagation()} initial={reducedMotion ? false : {opacity:0,y:35,scale:.86,rotateX:9}} animate={{opacity:1,y:0,scale:1,rotateX:0}} exit={{opacity:0,y:18,scale:.94}} transition={{type:'spring',stiffness:280,damping:24}}> <button className="icon-btn gift-detail-close" onClick={() => setSelectedGift(null)}><X size={18}/></button><div className="gift-detail-stage"><div className="gift-detail-aura"/><GiftVisual item={selectedGift} reducedMotion={reducedMotion}/></div><div className="eyebrow">ZENX COLLECTIBLES</div><h2>{selectedGift.title}</h2><p>Колекційний 3D-подарунок для твоїх розмов.</p><div className="gift-detail-price"><span>Ціна</span><b>{selectedGift.price} ZENX Coins</b></div><button className="auth-submit" disabled={giftBusy || walletCoins === null || walletCoins < selectedGift.price} onClick={() => void buyGift(selectedGift)}>{giftBusy ? 'Обробляємо…' : walletCoins !== null && walletCoins < selectedGift.price ? 'Недостатньо монет' : 'Придбати подарунок'}</button></motion.section></motion.div>}</AnimatePresence>
    {showPeople && <div className="modal-backdrop" onClick={() => setShowPeople(false)}><section className="people-modal" onClick={e => e.stopPropagation()}><header><div><div className="eyebrow">ZENX NETWORK</div><h2>Знайти людей</h2></div><button className="icon-btn" onClick={() => setShowPeople(false)}>×</button></header><div className="people-list">{people.map(person => <div className="person-row" key={person.id}><UserAvatar className="avatar" name={person.display_name} avatarUrl={person.avatar_url}/><div><b>{person.display_name}</b><span>@{person.username}</span></div><button onClick={() => startChat(person)} disabled={busy}>Написати</button></div>)}{!people.length && <div className="empty-state">Поки немає інших користувачів.</div>}</div></section></div>}
    {forwardingMessage && <div className="modal-backdrop forward-modal-backdrop" onClick={() => !forwardBusy && setForwardingMessage(null)}><section className="people-modal forward-modal" onClick={event => event.stopPropagation()}><header><div><div className="eyebrow">ZENX MESSENGER</div><h2>Переслать сообщение</h2></div><button type="button" className="icon-btn" onClick={() => setForwardingMessage(null)} disabled={forwardBusy}><X size={17}/></button></header><div className="forward-preview">{parseMediaBody(forwardingMessage.body) ? 'Вложение · ' + (parseMediaBody(forwardingMessage.body)?.name ?? 'файл') : forwardingMessage.body.slice(0, 180)}</div><div className="forward-target-list">{chats.filter(chat => chat.id !== forwardingMessage.conversation_id).map(chat => <button type="button" className="forward-target-row" key={chat.id} disabled={forwardBusy} onClick={() => void forwardMessageToChat(chat)}>{chat.kind === 'saved' ? <div className="avatar saved-avatar"><BookmarkCheck size={18}/></div> : <UserAvatar className="avatar" name={chatName(chat)} avatarUrl={chatAvatarUrl(chat)}/>}<span><b>{chatName(chat)}</b><small>{chat.kind === 'group' ? chat.members.length + ' участников' : chat.kind === 'saved' ? 'Личный чат' : 'Личный диалог'}</small></span>{forwardBusy ? <LoaderCircle size={16} className="spin"/> : <ChevronRight size={16}/>}</button>)}{!chats.some(chat => chat.id !== forwardingMessage.conversation_id) && <div className="empty-state">Нет других чатов для пересылки.</div>}</div></section></div>}
    {showGroupManagement && current?.kind === 'group' && <div className="modal-backdrop group-modal-backdrop" onClick={() => !groupActionBusy && setShowGroupManagement(false)}><section className="people-modal group-create-modal group-manage-modal" onClick={event => event.stopPropagation()}><header><div><div className="eyebrow">ZENX GROUPS</div><h2>Управление группой</h2></div><button type="button" className="icon-btn" onClick={() => setShowGroupManagement(false)} disabled={groupActionBusy}><X size={17}/></button></header><div className="group-management-summary"><b>{current.title ?? 'Группа ZENX'}</b><span>{current.members.length} участников</span></div><div className="group-member-heading"><b>Участники</b><span>{current.members.length}</span></div><div className="people-list group-member-list">{current.members.map(member => { const role = current.memberRoles?.[member.id] ?? 'member'; const label = role === 'owner' ? 'Владелец' : role === 'admin' ? 'Администратор' : 'Участник'; return <div className="group-member-option group-member-static" key={member.id}><UserAvatar className="avatar" name={member.display_name} avatarUrl={member.avatar_url}/><span className="group-member-copy"><b>{member.display_name}</b><small>@{member.username}</small></span><span className={'group-member-role ' + role}>{label}</span><div className="group-member-moderation-actions">{member.id !== session.user.id && (current.memberRoles?.[session.user.id] === 'owner' || (current.memberRoles?.[session.user.id] === 'admin' && role === 'member')) && <button type="button" className="group-member-remove" disabled={groupMemberBusyId !== null || groupActionBusy} onClick={() => void removeGroupMember(member)} aria-label={'Удалить ' + member.display_name} title="Удалить участника">{groupMemberBusyId === member.id ? <LoaderCircle size={14} className="spin"/> : <Trash2 size={14}/>}</button>}{member.id !== session.user.id && current.memberRoles?.[session.user.id] === 'owner' && role !== 'owner' && <button type="button" className="group-member-role-action" disabled={groupMemberBusyId !== null || groupActionBusy} onClick={() => void changeGroupMemberRole(member, role === 'admin' ? 'member' : 'admin')} title={role === 'admin' ? 'Снять права администратора' : 'Назначить администратором'}>{groupMemberBusyId === member.id ? <LoaderCircle size={14} className="spin"/> : role === 'admin' ? <UserRound size={14}/> : <ShieldCheck size={14}/>}<span>{role === 'admin' ? 'Снять админа' : 'Сделать админом'}</span></button>}</div></div>; })}</div>{(current.memberRoles?.[session.user.id] === 'owner' || current.memberRoles?.[session.user.id] === 'admin') && <form className="group-rename-form" onSubmit={renameCurrentGroup}><label className="group-title-field"><span>Название группы</span><input value={groupTitleDraft} onChange={event => setGroupTitleDraft(event.target.value)} maxLength={60} minLength={2} required/></label><button type="submit" className="profile-save" disabled={groupActionBusy || groupTitleDraft.trim().length < 2}>{groupActionBusy ? 'Сохраняю…' : 'Сохранить название'}</button></form>}{(current.memberRoles?.[session.user.id] === 'owner' || current.memberRoles?.[session.user.id] === 'admin') && <section className="group-invite-panel"><div className="group-invite-heading"><b>Пригласить участников</b><span>До 25 за раз</span></div><div className="people-list group-member-list group-invite-list">{people.filter(person => !current.members.some(member => member.id === person.id)).map(person => <label className={`group-member-option ${groupInviteIds.includes(person.id) ? 'selected' : ''}`} key={person.id}><input type="checkbox" checked={groupInviteIds.includes(person.id)} disabled={groupInviteBusy || groupInviteIds.length >= 25 && !groupInviteIds.includes(person.id)} onChange={event => setGroupInviteIds(existing => event.target.checked ? [...existing, person.id] : existing.filter(id => id !== person.id))}/><UserAvatar className="avatar" name={person.display_name} avatarUrl={person.avatar_url}/><span className="group-member-copy"><b>{person.display_name}</b><small>@{person.username}</small></span><span className="group-member-check"><Check size={14}/></span></label>)}{!people.filter(person => !current.members.some(member => member.id === person.id)).length && <div className="empty-state">Нет контактов для добавления. Сначала найди новых пользователей в разделе «Контакты».</div>}</div><div className="group-invite-footer"><span>{groupInviteIds.length} выбрано</span><button type="button" className="profile-save" onClick={() => void inviteGroupMembers()} disabled={groupInviteBusy || groupInviteIds.length === 0}>{groupInviteBusy ? 'Добавляем…' : `Добавить · ${groupInviteIds.length}`}</button></div></section>}<div className="group-management-actions"><button type="button" className="group-leave-button" onClick={() => void leaveCurrentGroup()} disabled={groupActionBusy}>{groupActionBusy ? <LoaderCircle size={15} className="spin"/> : <LogOut size={15}/>} Покинуть группу</button><button type="button" className="group-close-button" onClick={() => setShowGroupManagement(false)} disabled={groupActionBusy}>Закрыть</button></div><p className="settings-note">Если владелец выйдет, приложение автоматически передаст роль следующему администратору или участнику. Если владелец был один, группа будет удалена.</p></section></div>}
    {showCreateGroup && <div className="modal-backdrop group-modal-backdrop" onClick={() => !groupBusy && setShowCreateGroup(false)}><section className="people-modal group-create-modal" onClick={event => event.stopPropagation()}><header><div><div className="eyebrow">ZENX GROUPS</div><h2>Новая группа</h2></div><button type="button" className="icon-btn" onClick={() => setShowCreateGroup(false)} disabled={groupBusy}><X size={17}/></button></header><form onSubmit={createGroup}><label className="group-title-field"><span>Название группы</span><input value={groupTitle} onChange={event => setGroupTitle(event.target.value)} placeholder="Например, Команда" maxLength={60} minLength={2} required/></label><div className="group-member-heading"><b>Участники</b><span>{groupMemberIds.length} выбрано</span></div><div className="people-list group-member-list">{people.map(person => <label className={`group-member-option ${groupMemberIds.includes(person.id) ? 'selected' : ''}`} key={person.id}><input type="checkbox" checked={groupMemberIds.includes(person.id)} onChange={event => setGroupMemberIds(current => event.target.checked ? [...current, person.id] : current.filter(id => id !== person.id))}/><UserAvatar className="avatar" name={person.display_name} avatarUrl={person.avatar_url}/><span className="group-member-copy"><b>{person.display_name}</b><small>@{person.username}</small></span><span className="group-member-check"><Check size={14}/></span></label>)}{!people.length && <div className="empty-state">Пока некого добавить. Сначала пригласи людей в ZENX.</div>}</div><button className="profile-save group-submit" type="submit" disabled={groupBusy || !groupTitle.trim() || groupMemberIds.length === 0}>{groupBusy ? 'Создаю группу…' : `Создать группу · ${groupMemberIds.length}`}</button></form></section></div>}
  </div>;
}
