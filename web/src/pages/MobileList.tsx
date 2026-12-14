import {useTranslation} from 'react-i18next';
import {Plus, Plug, Settings as Cog} from 'lucide-react';

import {Avatar} from '../components/Avatar';

const text=(v:{zh:string;en:string},lng:string)=>v[lng==='en'?'en':'zh'];

export function ConversationRow({c,active,onPick}:{c:any;active:boolean;onPick:(id:string)=>void}){
  const {t,i18n}=useTranslation();
  const name=c.assistant?text(c.assistant.name,i18n.language):text(c.name,i18n.language);
  return <button className={`mobile-row ${active?'active':''}`} aria-current={active || undefined} onClick={()=>onPick(c.id)}>
    <span className="ml-av">
      {c.assistant?<Avatar assistant={c.assistant}/>:<span className="avatar img"><img src="/avatars/group.svg" alt={t('groupName')}/></span>}
      {c.online?<i className="ml-online"/>:null}
      {c.unread?<span className="ml-badge">{c.unread}</span>:null}
    </span>
    <span className="ml-body">
      <b>{name}</b>
      <small>{text(c.preview,i18n.language)}</small>
    </span>
    {c.time && <time>{c.time}</time>}
  </button>
}

export function MobileList({active,onPick,conversations,onCreate,onCaps,onSettings,onNewRoom}:{
  active:string;onPick:(id:string)=>void;conversations:any[];onCreate?:()=>void;onCaps?:()=>void;onSettings?:()=>void;onNewRoom:()=>void}){
  const {t}=useTranslation();
  return <section className="mobile-list">
    <header className="mobile-list-head"><span className="brand">{t('brand')}</span>
      <div className="ml-actions">
        <button className="icon-btn" onClick={onCreate} aria-label={t('createAssistant')}><Plus size={18}/></button>
        <button className="icon-btn" onClick={onCaps} aria-label={t('capabilities')}><Plug size={17}/></button>
        <button className="icon-btn" onClick={onSettings} aria-label={t('settings')}><Cog size={17}/></button>
      </div>
    </header>
    <div className="ml-list">
      {conversations.length === 0 && <div className="empty">{t('noConversations')}</div>}
      <div className="group-label">{t('myAssistants')}</div>
      {conversations.filter((c:any)=>c.kind==='assistant').map((c:any)=><ConversationRow key={c.id} c={c} active={active===c.id} onPick={onPick}/>)}
      <div className="group-label mobile-group-head">{t('groups')}
        <button className="icon-btn" onClick={onNewRoom} aria-label={t('newRoom')}><Plus size={17}/></button>
      </div>
      {conversations.filter((c:any)=>c.kind==='group').map((c:any)=><ConversationRow key={c.id} c={c} active={active===c.id} onPick={onPick}/>)}
    </div>
  </section>
}
