import React,{useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter,useNavigate,useLocation} from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import './i18n';

import {Sidebar} from './features/sidebar/Sidebar';
import {ChatView} from './pages/ChatView';
import {MobileList} from './pages/MobileList';
import {Capabilities} from './pages/Capabilities';
import {LiveChat} from './pages/LiveChat';
import {CreateAssistant} from './pages/CreateAssistant';
import {Gallery} from './pages/Gallery';
import {SharedChat} from './pages/SharedChat';
import {SharePage} from './pages/SharePage';
import {Login} from './pages/Login';
import {ErrorBoundary} from './components/ErrorBoundary';
import {AssistantEdit} from './pages/AssistantEdit';
import {Usage} from './pages/Usage';
import {Settings} from './pages/Settings';
import {RoomChat} from './pages/RoomChat';
import {RoomInvite} from './pages/RoomInvite';
import {RoomCreate} from './pages/RoomCreate';
import {useData} from './hooks/useData';
import {Profile} from './components/Profile';
import './styles/tokens.css';


// 微信 / X5 WebView 常把 CSS 视口报成桌面宽度，媒体查询会失效。
// 用 UA + innerWidth 双判断，给 <html> 打上 data-mobile，CSS 里有对应规则。
const ua = navigator.userAgent;
const looksMobile = /MicroMessenger|Android|iPhone|iPod|iPad|Mobile|HarmonyOS/i.test(ua) || window.innerWidth <= 767;
if (looksMobile) document.documentElement.dataset.mobile = '1';

function Diag(){
  const {t}=useTranslation();
  const [d,setD]=useState<any>({});
  useEffect(()=>{
    const tick=()=>{
      const c=document.querySelector('.composer') as HTMLElement|null;
      const r=c?.getBoundingClientRect();
      const vv=(window as any).visualViewport;
      setD({
        innerW:window.innerWidth,innerH:window.innerHeight,
        vvH:vv?Math.round(vv.height):'-',
        vvTop:vv?Math.round(vv.offsetTop):'-',
        scrollY:Math.round(window.scrollY),
        docH:document.documentElement.scrollHeight,
        compBottom:r?Math.round(r.bottom):'-',
        compH:r?Math.round(r.height):'-',
      });
    };
    tick();
    const id=setInterval(tick,500);
    window.addEventListener('resize',tick);
    return ()=>{clearInterval(id);window.removeEventListener('resize',tick)};
  },[]);
  return <div style={{position:'fixed',left:6,bottom:6,zIndex:99,background:'rgba(0,0,0,.78)',color:'#0f0',
    font:'10px/1.4 ui-monospace,monospace',padding:'4px 6px',borderRadius:6,pointerEvents:'none',whiteSpace:'pre'}}>
    {Object.entries(d).map(([k,v])=>`${t('diag_' + k)}=${v}`).join('\n')}
  </div>;
}
function App(){const {t,i18n:language}=useTranslation();const nav=useNavigate();const loc=useLocation();const [selected,setActive]=useState(loc.pathname.split('/').pop()||'critic');const [toast,setToast]=useState('');const [roomCreator,setRoomCreator]=useState(false);
  const [auth,setAuth]=useState<{authEnabled:boolean;authed:boolean;role?:string}|null>(null);
  useEffect(()=>{fetch('/api/auth/me').then(r=>r.json()).then(setAuth)// 拿不到认证状态时默认『需要登录』，绝不能默认放行 —— 否则会看到未授权的假数据
    .catch(()=>setAuth({authEnabled:true,authed:false}))},[]);
  const {assistants,conversations,live,reload,loading,error:dataError,forbidden}=useData();

  const inChat = loc.pathname.startsWith('/chat');
  const active = inChat || conversations.some(c => c.id === selected) ? selected : conversations[0]?.id || '';
  const [theme,setTheme]=useState(localStorage.getItem('theme')||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'));useEffect(()=>{document.documentElement.dataset.theme=theme;localStorage.setItem('theme',theme)},[theme]);useEffect(()=>{const q=new URLSearchParams(location.search);if(q.get('theme'))setTheme(q.get('theme')!)},[]);useEffect(()=>{if(toast){const id=setTimeout(()=>setToast(''),1800);return()=>clearTimeout(id)}},[toast]);useEffect(()=>{const m=loc.pathname.match(/^\/chat\/([^/]+)/);if(m&&m[1]!==active)setActive(m[1]);},[loc.pathname]);
  const isRoom=(id:string)=>conversations.some((c:any)=>c.id===id&&c.kind==='group');
  const pick=(id:string)=>{setActive(id);nav((live&&isRoom(id)?`/room/${id}`:`/chat/${id}`)+loc.search)};const assistant=assistants.find(x=>x.id===active);

  if(auth&&auth.authEnabled&&!auth.authed) return <Login onDone={()=>location.reload()}/>;
  if(auth?.authed && /^\/room-invite\/?$/.test(loc.pathname)) return <RoomInvite key={loc.hash} fragment={loc.hash} onJoined={id=>nav('/room/'+id,{replace:true})} onBack={()=>nav('/')}/>;
  if(!auth || loading) return <main className="loading empty" role="status">{t('loading')}</main>;
  if (!/^\/(?:usage|capabilities|settings|dev|create|(?:chat|room|edit|a)\/[^/]+)?\/?$/.test(loc.pathname)) {
    return <main className="app-loadfail"><section className="alf-card">
      <h1>{t('pageNotFound')}</h1>
      <button className="btn" onClick={()=>nav('/')}>{t('backHome')}</button>
    </section></main>;
  }
  const sharedCard = inChat && assistants.find(a => loc.pathname === `/chat/${a.id}`);
  const openCreated = (slug: string) => { reload(); nav('/chat/' + slug); };
  if (auth.role === 'user' && loc.pathname === '/create') {
    return <CreateAssistant regular onCreated={openCreated} onBack={() => nav('/')} />;
  }
  if (auth.role === 'user' && loc.pathname.startsWith('/edit/') && !dataError) {
    const slug = loc.pathname.split('/')[2];
    if (!assistants.some(a => a.id === slug && a.owned)) return <main className="empty">{t('notFound')} <button className="btn" onClick={() => nav('/')}>{t('backHome')}</button></main>;
    return <AssistantEdit regular key={slug} slug={slug} onSaved={openCreated} onBack={() => nav('/')} onDeleted={() => { reload(); nav('/'); }} />;
  }
  if(auth.role === 'user' && sharedCard && !dataError) return <div className="app is-chat" style={{flexDirection: 'column'}}>
    {sharedCard.owned && <div className="owned-chat-actions"><button className="btn" onClick={() => nav('/edit/' + sharedCard.id)}>{t('editAssistant')}</button></div>}
    <LiveChat key={sharedCard.id} shared slug={sharedCard.id} meta={sharedCard} onBack={()=>nav('/')} onToast={setToast}/>
    {toast && <div className="toast">{toast}</div>}
  </div>;
  if(auth.role === 'user') return <main className="app-loadfail published-home"><section className="alf-card">
    <Gallery.Published onCreated={openCreated} assistants={assistants} failed={forbidden || Boolean(dataError)} onRetry={reload} onOpen={slug=>nav(`/chat/${slug}`)} />
    <button className="btn" onClick={()=>language.changeLanguage(language.language==='en'?'zh-CN':'en')}>{t('switchLanguage')}</button>
    <button className="btn" onClick={async()=>{
      try { const response=await fetch('/api/auth/logout',{method:'POST'}); if(!response.ok) throw new Error(); location.reload(); }
      catch { setToast(t('loadFailed')); }
    }}>{t('signOut')}</button>{toast && <p role="alert">{toast}</p>}
  </section></main>;
  if(loc.pathname === '/usage' || loc.pathname === '/usage/') return <Usage assistants={assistants} onBack={()=>nav('/settings')}/>;
  if(loc.pathname.startsWith('/capabilities')) return <Capabilities onBack={()=>nav('/')}/>;
  if(dataError) return (
    <div className="app-loadfail">
      <div className="alf-card">
        <b>{t('loadFailed')}</b>
        <p className="mono-sm">{dataError}</p>
        <p className="hint">{t('loadHint')}</p>
        <button className="btn primary" onClick={()=>location.reload()}>{t('refresh')}</button>
      </div>
    </div>
  );
  if(loc.pathname.startsWith('/room/')) return <div className="app is-chat standalone-room"><RoomChat id={loc.pathname.split('/')[2]||''} onBack={()=>nav('/')}/></div>;
  if(loc.pathname.startsWith('/edit/')) return <AssistantEdit slug={loc.pathname.split('/')[2]||''} onBack={()=>nav('/')} onSaved={(sl)=>{reload();nav(`/chat/${sl}`)}} onDeleted={()=>{reload();nav('/')}}/>;
  if(loc.pathname.startsWith('/settings')) return <Settings onBack={()=>nav('/')} theme={theme} setTheme={setTheme}/>;
  if(loc.pathname.startsWith('/a/')) return <SharePage slug={loc.pathname.split('/')[2]||''} onBack={()=>nav('/')} onOpenChat={(sl)=>nav(`/chat/${sl}`)}/>;
  if(loc.pathname.startsWith('/dev')) return <Gallery onBack={()=>nav('/')}/>;
  if(loc.pathname.startsWith('/create')) return <CreateAssistant onBack={()=>nav('/')} onCreated={(slug)=>{reload();nav(`/chat/${slug}`)}}/>;return <div className={`app${inChat?' is-chat':''}`}><Sidebar active={active} onPick={pick} theme={theme} setTheme={setTheme} onOpenCaps={()=>nav('/capabilities')} onOpenCreate={()=>nav('/create')} onOpenSettings={()=>nav('/settings')} onNewRoom={()=>setRoomCreator(true)} conversations={conversations}/><MobileList onNewRoom={()=>setRoomCreator(true)} active={active} onPick={pick} conversations={conversations} onCreate={()=>nav('/create')} onCaps={()=>nav('/capabilities')} onSettings={()=>nav('/settings')}/>{!inChat && !conversations.length ? <main className="chat"><div className="empty">{t('noConversations')}</div></main> : live && isRoom(active) ? <RoomChat id={active} onBack={()=>nav('/')}/> : live?<LiveChat slug={active} meta={assistants.find(a=>a.id===active)} onBack={()=>nav('/')} onToast={setToast} onEdit={(sl)=>nav(`/edit/${sl}`)} key={active}/>:<ChatView active={active} onBack={()=>nav('/')} onToast={setToast}/>}{assistant&&active!=='group'&&<Profile assistant={assistant} onToast={setToast} onShare={(sl)=>nav(`/a/${sl}`)} onEdit={(sl)=>nav(`/edit/${sl}`)}/>}<div className="top-tools"><button aria-label={t('switchLanguageLabel')} onClick={()=>language.changeLanguage(language.language==='en'?'zh-CN':'en')}>{t('switchLanguage')}</button></div>{roomCreator&&<RoomCreate assistants={assistants} onClose={()=>setRoomCreator(false)} onCreated={(id)=>{setRoomCreator(false);nav(`/room/${id}`)}}/>}{toast&&<div className="toast">{toast}</div>}{new URLSearchParams(location.search).get('diag')&&<Diag/>}</div>}
function Routes() {
  const match = useLocation().pathname.match(/^\/s\/([^/]+)\/?$/);
  return match ? <SharedChat key={match[1]} token={match[1]}/> : <App/>;
}
createRoot(document.getElementById('root')!).render(<ErrorBoundary><BrowserRouter><Routes/></BrowserRouter></ErrorBoundary>);
