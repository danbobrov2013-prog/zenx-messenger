import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Atom, Search, Plus, Send, LogOut, Users, MessageCircle, Settings, ArrowLeft, ShieldCheck, LoaderCircle } from 'lucide-react';
import type { Session, User } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from './supabase';

type Profile = { id: string; username: string; display_name: string; avatar_url: string | null };
type Message = { id: number; conversation_id: string; sender_id: string; body: string; created_at: string };
type Chat = { id: string; kind: string; title: string | null; created_at: string; members: Profile[]; messages: Message[] };

const initials = (name: string) => name.trim().slice(0, 1).toUpperCase() || 'Z';
const timeLabel = (value?: string) => value ? new Date(value).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' }) : '';
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Сталася невідома помилка';

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [chats, setChats] = useState<Chat[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [people, setPeople] = useState<Profile[]>([]);
  const [showPeople, setShowPeople] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mobileChat, setMobileChat] = useState(false);

  useEffect(() => {
    if (!supabase) { setAuthReady(true); return; }
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setAuthReady(true); });
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);

  const loadChats = useCallback(async () => {
    if (!supabase || !session?.user) return;
    setBusy(true);
    const { data, error } = await supabase.from('conversations')
      .select('id,kind,title,created_at,conversation_members(user_id,profiles(id,username,display_name,avatar_url)),messages(id,conversation_id,sender_id,body,created_at)')
      .order('created_at', { ascending: false });
    if (error) setNotice(error.message);
    else {
      const mapped = (data ?? []).map((row: any) => ({
        id: row.id, kind: row.kind, title: row.title, created_at: row.created_at,
        members: (row.conversation_members ?? []).map((m: any) => m.profiles).filter(Boolean),
        messages: (row.messages ?? []).sort((a: Message, b: Message) => a.created_at.localeCompare(b.created_at)).slice(-100),
      })) as Chat[];
      setChats(mapped);
      setActiveId(current => current && mapped.some(c => c.id === current) ? current : mapped[0]?.id ?? null);
    }
    setBusy(false);
  }, [session?.user?.id]);

  useEffect(() => { if (session) loadChats(); else { setChats([]); setActiveId(null); } }, [session, loadChats]);

  useEffect(() => {
    const client = supabase;
    const userId = session?.user?.id;
    if (!client || !userId) return;
    const channel = client.channel('zenx-live-messages')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, payload => {
        const next = payload.new as Message;
        if (!next?.conversation_id) return;
        setChats(current => current.map(chat => {
          if (chat.id !== next.conversation_id) return chat;
          if (chat.messages.some(message => message.id === next.id)) return chat;
          return { ...chat, messages: [...chat.messages, next] };
        }));
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversation_members', filter: `user_id=eq.${userId}` }, () => loadChats())
      .subscribe();
    return () => { void client.removeChannel(channel); };
  }, [session?.user?.id, loadChats]);

  const current = chats.find(chat => chat.id === activeId) ?? null;
  const otherMembers = (chat: Chat) => chat.members.filter(member => member.id !== session?.user.id);
  const chatName = (chat: Chat) => chat.kind === 'direct'
    ? otherMembers(chat)[0]?.display_name ?? otherMembers(chat)[0]?.username ?? 'Новий чат'
    : chat.title ?? 'Група ZENX';
  const filtered = useMemo(() => chats.filter(chat => {
    const name = chatName(chat).toLowerCase();
    const last = chat.messages.at(-1)?.body.toLowerCase() ?? '';
    return name.includes(query.toLowerCase()) || last.includes(query.toLowerCase());
  }), [chats, query, session?.user?.id]);

  async function authenticate(event: React.FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    setAuthBusy(true); setNotice('');
    const result = authMode === 'signup'
      ? await supabase.auth.signUp({ email, password, options: { data: { display_name: displayName.trim() || 'ZENX User' } } })
      : await supabase.auth.signInWithPassword({ email, password });
    if (result.error) setNotice(result.error.message);
    else if (authMode === 'signup' && !result.data.session) setNotice('Перевір пошту та підтвердь реєстрацію, потім увійди.');
    setAuthBusy(false);
  }

  async function signOut() { if (supabase) await supabase.auth.signOut(); }

  async function openPeople() {
    if (!supabase) return;
    setShowPeople(true); setNotice('');
    const { data, error } = await supabase.from('profiles').select('id,username,display_name,avatar_url').neq('id', session?.user.id ?? '').order('display_name').limit(100);
    if (error) setNotice(error.message); else setPeople((data ?? []) as Profile[]);
  }

  async function startChat(person: Profile) {
    if (!supabase) return;
    setBusy(true); setNotice('');
    const { data, error } = await supabase.rpc('create_direct_conversation', { p_other_user_id: person.id });
    if (error) setNotice(error.message);
    else { await loadChats(); setActiveId(data as string); setShowPeople(false); setMobileChat(true); }
    setBusy(false);
  }

  async function sendMessage(event?: React.FormEvent) {
    event?.preventDefault();
    const body = draft.trim();
    if (!body || !current || !supabase || !session?.user) return;
    setDraft('');
    const { data, error } = await supabase.from('messages')
      .insert({ conversation_id: current.id, sender_id: session.user.id, body })
      .select('id,conversation_id,sender_id,body,created_at').single();
    if (error) { setDraft(body); setNotice(error.message); }
    else setChats(existing => existing.map(chat => chat.id === current.id && !chat.messages.some(m => m.id === data.id)
      ? { ...chat, messages: [...chat.messages, data as Message] } : chat));
  }

  if (!isSupabaseConfigured) return <div className="auth-screen"><div className="auth-card"><div className="auth-brand"><Atom size={30}/></div><h1>ZENX MESSENGER</h1><p>Хмарне підключення ще не налаштоване.</p><p>Додай VITE_SUPABASE_URL та VITE_SUPABASE_PUBLISHABLE_KEY у змінні середовища збірки.</p></div></div>;
  if (!authReady) return <div className="auth-screen"><LoaderCircle className="spin"/></div>;
  if (!session) return <div className="auth-screen"><motion.form initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="auth-card" onSubmit={authenticate}>
    <div className="auth-brand"><Atom size={30}/></div><div className="eyebrow">ZENX TECHNOLOGIES</div><h1>{authMode === 'login' ? 'З поверненням' : 'Створи акаунт'}</h1><p>Твій простір для спілкування.</p>
    {authMode === 'signup' && <label>Ім’я<input value={displayName} onChange={e => setDisplayName(e.target.value)} placeholder="Як тебе звати?" maxLength={60}/></label>}
    <label>Email<input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="name@example.com" required autoComplete="email"/></label>
    <label>Пароль<input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Мінімум 6 символів" minLength={6} required autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}/></label>
    {notice && <div className="auth-notice">{notice}</div>}
    <button className="auth-submit" disabled={authBusy}>{authBusy ? 'Зачекай…' : authMode === 'login' ? 'Увійти' : 'Зареєструватися'}</button>
    <button type="button" className="auth-switch" onClick={() => { setAuthMode(authMode === 'login' ? 'signup' : 'login'); setNotice(''); }}>{authMode === 'login' ? 'Немає акаунта? Створити' : 'Вже маєш акаунт? Увійти'}</button>
  </motion.form></div>;

  return <div className="shell">
    <aside className="rail"><div className="brand"><Atom size={25}/></div><button className="rail-btn selected" title="Повідомлення"><MessageCircle/></button><button className="rail-btn" onClick={openPeople} title="Контакти"><Users/></button><div className="rail-bottom"><button className="rail-btn" onClick={signOut} title="Вийти"><LogOut/></button><div className="profile-mini">{initials(session.user.email ?? 'Z')}</div></div></aside>
    <section className={`sidebar ${mobileChat ? 'hide-mobile' : ''}`}>
      <header className="side-head"><div><div className="eyebrow">ZENX TECHNOLOGIES</div><h1>Повідомлення</h1></div><button className="icon-btn" onClick={openPeople} aria-label="Новий чат"><Plus size={19}/></button></header>
      <div className="search"><Search size={17}/><input placeholder="Пошук чатів…" value={query} onChange={e => setQuery(e.target.value)}/></div>
      <div className="chat-list">{filtered.map(chat => <motion.button layout whileTap={{ scale: .985 }} key={chat.id} className={`chat-row ${activeId === chat.id ? 'chosen' : ''}`} onClick={() => { setActiveId(chat.id); setMobileChat(true); }}>
        <div className="avatar">{initials(chatName(chat))}</div><div className="chat-meta"><div className="chat-top"><b>{chatName(chat)}</b><time>{timeLabel(chat.messages.at(-1)?.created_at ?? chat.created_at)}</time></div><div className="chat-bottom"><span>{chat.messages.at(-1)?.body ?? 'Почни розмову'}</span></div></div>
      </motion.button>)}
      {!filtered.length && <div className="empty-state">{busy ? 'Завантаження чатів…' : 'Поки немає чатів. Натисни +, щоб знайти людей.'}</div>}</div>
      <div className="sidebar-footer"><div className="secure"><span className="pulse"/> Підключено до Supabase</div><span>ZENX MESSENGER <b>1.0.0</b></span></div>
    </section>
    <main className={`conversation ${mobileChat ? 'show-mobile' : ''}`}>
      {current ? <>
        <header className="chat-header"><button className="back icon-btn" onClick={() => setMobileChat(false)}><ArrowLeft/></button><div className="avatar small">{initials(chatName(current))}</div><div className="person"><b>{chatName(current)}</b><span>Захищений чат ZENX</span></div><div className="header-actions"><button className="icon-btn" onClick={openPeople}><Users/></button><button className="icon-btn" onClick={signOut}><Settings/></button></div></header>
        <div className="messages"><div className="date-pill">ZENX MESSENGER</div><AnimatePresence initial={false}>{current.messages.map(message => <motion.div key={message.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className={`message-line ${message.sender_id === session.user.id ? 'mine' : ''}`}><div className="bubble">{message.body}<div className="msg-time">{timeLabel(message.created_at)} {message.sender_id === session.user.id ? '✓✓' : ''}</div></div></motion.div>)}</AnimatePresence>{!current.messages.length && <div className="empty-state">Це початок вашої розмови. Напиши перше повідомлення.</div>}</div>
        <div className="composer-wrap"><form className="composer" onSubmit={sendMessage}><input value={draft} onChange={e => setDraft(e.target.value)} placeholder="Написати повідомлення…" maxLength={10000}/><button className="send" disabled={!draft.trim()}><Send size={17}/></button></form><div className="hint"><ShieldCheck size={12}/> Повідомлення синхронізуються через Supabase Realtime</div></div>
      </> : <div className="welcome"><div className="auth-brand"><Atom size={36}/></div><h2>ZENX MESSENGER</h2><p>Обери чат або знайди контакт, щоб почати спілкування.</p><button className="auth-submit" onClick={openPeople}>Знайти людей</button></div>}
      {notice && <div className="toast" role="status">{notice}<button onClick={() => setNotice('')}>×</button></div>}
    </main>
    <aside className="details"><div className="detail-top"><span>ОБЛІКОВИЙ ЗАПИС</span><button className="icon-btn" onClick={signOut}><LogOut size={17}/></button></div><div className="detail-avatar">{initials(session.user.email ?? 'Z')}</div><h2>{session.user.email}</h2><p>ZENX ID · {session.user.id.slice(0, 8)}</p><div className="online-label">● Авторизовано</div><div className="detail-section"><b>Безпека</b><div className="info-item"><span>Сесія</span><strong>Активна</strong></div><div className="info-item"><span>Сховище</span><strong>Supabase</strong></div></div><div className="detail-card"><ShieldCheck size={18}/><div><b>ZENX Shield</b><span>Доступ контролюється RLS</span></div></div></aside>
    {showPeople && <div className="modal-backdrop" onClick={() => setShowPeople(false)}><section className="people-modal" onClick={e => e.stopPropagation()}><header><div><div className="eyebrow">ZENX NETWORK</div><h2>Знайти людей</h2></div><button className="icon-btn" onClick={() => setShowPeople(false)}>×</button></header><div className="people-list">{people.map(person => <div className="person-row" key={person.id}><div className="avatar">{initials(person.display_name)}</div><div><b>{person.display_name}</b><span>@{person.username}</span></div><button onClick={() => startChat(person)} disabled={busy}>Написати</button></div>)}{!people.length && <div className="empty-state">Поки немає інших користувачів.</div>}</div></section></div>}
  </div>;
}
