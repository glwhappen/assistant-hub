export type LocaleText={zh:string;en:string}; export type Assistant={id:string;avatar:string;avatarSrc?:string;className:string;name:LocaleText;role:LocaleText;tagline:LocaleText;model:string;skills:string[]};
export const assistants:Assistant[]=[
 {id:'critic',avatarSrc:'/avatars/owl.webp',avatar:'评',className:'a1',name:{zh:'毒舌影评人',en:'Film Critic'},role:{zh:'电影 / 犀利点评',en:'Film / Sharp takes'},tagline:{zh:'好电影值得夸，烂片更值得说。',en:'Good films deserve praise; bad films deserve honesty.'},model:'glm-4.6',skills:['影评','结构分析']},
 {id:'cook',avatarSrc:'/avatars/fox.webp',avatar:'菜',className:'a2',name:{zh:'菜谱参谋',en:'Recipe Advisor'},role:{zh:'料理 / 冰箱清空',en:'Cooking / Pantry rescue'},tagline:{zh:'做饭这件事我只讲两件事：好吃、省事。',en:'Cooking should be tasty and easy.'},model:'glm-4.6',skills:['家常菜','营养']},
 {id:'ops',avatarSrc:'/avatars/bear.webp',avatar:'运',className:'a3',name:{zh:'运维老哥',en:'Ops Buddy'},role:{zh:'运维 / 故障排查',en:'Ops / Debugging'},tagline:{zh:'先看日志，别急着重启。',en:'Read the logs before restarting.'},model:'glm-4.6',skills:['Linux','网络']},
 {id:'translator',avatarSrc:'/avatars/rabbit.webp',avatar:'翻',className:'a4',name:{zh:'翻译官',en:'Translator'},role:{zh:'语言 / 技术文档',en:'Language / Docs'},tagline:{zh:'让每一句话都准确又自然。',en:'Every sentence, accurate and natural.'},model:'glm-4.6',skills:['中英互译','润色']}
];
