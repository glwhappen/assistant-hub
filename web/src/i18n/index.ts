import i18n from 'i18next'; import {initReactI18next} from 'react-i18next'; import zh from './locales/zh-CN.json'; import en from './locales/en.json';
i18n.use(initReactI18next).init({resources:{'zh-CN':{translation:zh},en:{translation:en}},lng:localStorage.getItem('language')||'zh-CN',fallbackLng:'en',interpolation:{escapeValue:false}}); export default i18n;
