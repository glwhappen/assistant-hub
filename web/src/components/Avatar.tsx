import {useTranslation} from 'react-i18next';
import {Assistant} from '../mocks/assistants';
export function Avatar({assistant,small=false}:{assistant:Assistant;small?:boolean}){
  const {i18n}=useTranslation();
  const size=small?' small':'';
  if(assistant.avatarSrc){
    return <span className={`avatar img${size}`}><img src={assistant.avatarSrc} alt={assistant.name[i18n.language === 'en' ? 'en' : 'zh']}/></span>;
  }
  return <span className={`avatar ${assistant.className}${size}`}>{assistant.avatar}</span>;
}
