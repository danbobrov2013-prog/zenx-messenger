import { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Atom, Search, Plus, Send, Paperclip, Smile, Phone, Video, MoreVertical, MessageCircle, Users, Radio, Settings, Bell, CheckCheck, ArrowLeft, Sparkles } from 'lucide-react';

type Chat = { id:number; name:string; handle:string; text:string; time:string; unread:number; color:string; online:boolean; messages:{from:'me'|'them';text:string;time:string}[] };
const initial:Chat[]=[
 {id:1,name:'Олександр',handle:'@olex',text:'Ти вже бачив новий дизайн?',time:'20:14',unread:2,color:'#7667f7',online:true,messages:[{from:'them',text:'Привіт! Як тобі ZENX?',time:'20:10'},{from:'me',text:'Виглядає дуже круто. Працюємо далі 🚀',time:'20:11'},{from:'them',text:'Ти вже бачив новий дизайн?',time:'20:14'}]},
 {id:2,name:'ZENX Team',handle:'@zenx_team',text:'Оновлення вже скоро ⚡',time:'19:48',unread:0,color:'#16b8a6',online:true,messages:[{from:'them',text:'Оновлення вже скоро ⚡',time:'19:48'}]},
 {id:3,name:'Марія',handle:'@maria',text:'Дякую за допомогу!',time:'18:32',unread:0,color:'#e58bba',online:false,messages:[{from:'them',text:'Дякую за допомогу!',time:'18:32'}]},
 {id:4,name:'Розробники',handle:'@dev_chat',text:'Збираємо ідеї для релізу',time:'Вчора',unread:0,color:'#e6a34d',online:false,messages:[{from:'them',text:'Збираємо ідеї для релізу',time:'Вчора'}]}
];
export default function App(){
 const [chats,setChats]=useState(initial); const [active,setActive]=useState(1); const [query,setQuery]=useState(''); const [draft,setDraft]=useState(''); const [tab,setTab]=useState('Усі'); const [mobileChat,setMobileChat]=useState(false);
 const current=chats.find(c=>c.id===active)!;
 const visible=useMemo(()=>chats.filter(c=>(c.name+c.handle+c.text).toLowerCase().includes(query.toLowerCase())),[chats,query]);
 function send(){if(!draft.trim())return;const msg={from:'me' as const,text:draft.trim(),time:new Date().toLocaleTimeString('uk-UA',{hour:'2-digit',minute:'2-digit'})};setChats(old=>old.map(c=>c.id===active?{...c,text:msg.text,time:msg.time,messages:[...c.messages,msg]}:c));setDraft('')}
 return <div className="shell">
  <aside className="rail"><div className="brand"><Atom size={25}/></div><button className="rail-btn selected"><MessageCircle/></button><button className="rail-btn"><Users/></button><button className="rail-btn"><Radio/></button><div className="rail-bottom"><button className="rail-btn"><Settings/></button><div className="profile-mini">Z</div></div></aside>
  <section className={`sidebar ${mobileChat?'hide-mobile':''}`}>
   <header className="side-head"><div><div className="eyebrow">ZENX TECHNOLOGIES</div><h1>Повідомлення</h1></div><button className="icon-btn"><Plus size={19}/></button></header>
   <div className="search"><Search size={17}/><input placeholder="Пошук чатів..." value={query} onChange={e=>setQuery(e.target.value)}/><kbd>⌘ K</kbd></div>
   <div className="tabs">{['Усі','Непрочитані','Групи'].map(t=><button className={tab===t?'active':''} onClick={()=>setTab(t)} key={t}>{t}</button>)}</div>
   <div className="chat-list">{visible.filter(c=>tab!=='Непрочитані'||c.unread>0).filter(c=>tab!=='Групи'||c.name==='ZENX Team'||c.name==='Розробники').map(c=><motion.button layout whileTap={{scale:.985}} key={c.id} className={`chat-row ${active===c.id?'chosen':''}`} onClick={()=>{setActive(c.id);setMobileChat(true)}}><div className="avatar" style={{'--avatar':c.color} as React.CSSProperties}>{c.name==='ZENX Team'?<Atom size={21}/>:c.name.slice(0,1)}{c.online&&<i/>}</div><div className="chat-meta"><div className="chat-top"><b>{c.name}</b><time>{c.time}</time></div><div className="chat-bottom"><span>{c.text}</span>{c.unread>0&&<em>{c.unread}</em>}</div></div></motion.button>)}</div>
   <div className="sidebar-footer"><div className="secure"><span className="pulse"/> Усі системи працюють</div><span>ZENX MESSENGER <b>0.1.0</b></span></div>
  </section>
  <main className={`conversation ${mobileChat?'show-mobile':''}`}>
   <header className="chat-header"><button className="back icon-btn" onClick={()=>setMobileChat(false)}><ArrowLeft/></button><div className="avatar small" style={{'--avatar':current.color} as React.CSSProperties}>{current.name.slice(0,1)}</div><div className="person"><b>{current.name}</b><span>{current.online?'● У мережі':current.handle}</span></div><div className="header-actions"><button className="icon-btn"><Phone/></button><button className="icon-btn"><Video/></button><button className="icon-btn"><MoreVertical/></button></div></header>
   <div className="messages"><div className="date-pill">СЬОГОДНІ</div><AnimatePresence initial={false}>{current.messages.map((m,i)=><motion.div initial={{opacity:0,y:12,scale:.97}} animate={{opacity:1,y:0,scale:1}} transition={{duration:.22}} key={i} className={`message-line ${m.from==='me'?'mine':''}`}><div className="bubble">{m.text}<div className="msg-time">{m.time} {m.from==='me'&&<CheckCheck size={13}/>}</div></div></motion.div>)}</AnimatePresence></div>
   <div className="composer-wrap"><div className="composer"><button className="compose-icon"><Paperclip/></button><input value={draft} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>e.key==='Enter'&&send()} placeholder="Написати повідомлення..."/><button className="compose-icon"><Smile/></button><motion.button whileTap={{scale:.88}} className="send" onClick={send}><Send size={17}/></motion.button></div><div className="hint"><Sparkles size={12}/> Повідомлення захищені технологіями ZENX</div></div>
  </main>
  <aside className="details"><div className="detail-top"><span>ПРОФІЛЬ</span><button className="icon-btn"><MoreVertical size={17}/></button></div><div className="detail-avatar" style={{'--avatar':current.color} as React.CSSProperties}>{current.name.slice(0,1)}</div><h2>{current.name}</h2><p>{current.handle}</p><div className="online-label">{current.online?'● Зараз у мережі':'Не в мережі'}</div><div className="detail-actions"><button><Bell size={17}/></button><button><Search size={17}/></button></div><div className="detail-section"><b>Інформація</b><div className="info-item"><span>Тип чату</span><strong>Особистий</strong></div><div className="info-item"><span>ZENX ID</span><strong>{current.handle.slice(1)}</strong></div></div><div className="detail-card"><Atom size={18}/><div><b>ZENX Shield</b><span>Захист нового покоління</span></div></div></aside>
 </div>
}
