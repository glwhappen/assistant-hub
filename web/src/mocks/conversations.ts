import {assistants} from './assistants'; export type Block={type:'p'|'list'|'tool';text?:string;items?:string[];action?:string;summary?:string;detail?:string;time?:string}; export type Message={id:string;conv:string;sender:'me'|'assistant';assistant?:string;blocks?:Block[];text?:string;merged?:boolean};
export const conversations=[{id:'critic',kind:'assistant',assistant:assistants[0],preview:{zh:'《沙丘3》我看完了，说难听点…',en:'I watched Dune 3. To put it bluntly…'},time:'14:32'},{id:'cook',kind:'assistant',online:true,assistant:assistants[1],preview:{zh:'冰箱里的五花肉和青椒，建议做…',en:'Pork belly and peppers? I suggest…'},time:'12:08'},{id:'ops',kind:'assistant',unread:2,assistant:assistants[2],preview:{zh:'nginx 那个 502 是上游超时',en:'That nginx 502 is an upstream timeout'},time:'昨天'},{id:'translator',kind:'assistant',assistant:assistants[3],preview:{zh:'技术文档的中文我重写了一遍',en:'I rewrote the technical docs'},time:'周一'},{id:'group',kind:'group',name:{zh:'今晚吃什么·评审会',en:'Dinner Tonight · Review'},preview:{zh:'三位助手正在讨论菜单',en:'Three assistants are discussing the menu'},time:'11:20'}];
export const messages:Message[]=[
{id:'c1',conv:'critic',sender:'me',text:'帮我评价一下《沙丘3》，不要客气。'},
{id:'c2',conv:'critic',sender:'assistant',assistant:'critic',blocks:[{type:'p',text:'行，那我就不客气了。先说结论：**它是一部很努力，但不够大胆的续作。**'},{type:'p',text:'视觉依旧是顶级的，沙海和建筑的尺度感没有对手。但剧本把太多时间花在解释世界观上，人物反而像在替设定做 PPT。'},{type:'list',items:['优点：摄影、配乐、服化道依然封神','缺点：第三幕节奏拖沓，反派缺少层次']},{type:'tool',action:'搜索影评资料',summary:'找到 18 篇相关评论',detail:'GET /reviews/dune-3\nstatus: 200\nresults: 18',time:'1.8s'},{type:'p',text:'如果你喜欢宏大场面，可以去看；如果你期待人物像第一部一样有灵魂，建议把预期调低。'}]},

{id:'k1',conv:'cook',sender:'me',text:'今晚想吃红烧肉，但家里只有五花肉和冰糖，别的调料基本没有。'},
{id:'k2',conv:'cook',sender:'assistant',assistant:'cook',blocks:[{type:'p',text:'那就做**冰糖版红烧肉**，三样东西够了：五花肉、冰糖、盐。'},{type:'p',text:'关键只有一个——**糖色要炒到枣红色马上下肉**，再晚十秒就发苦。没老抽不影响，糖色本身就上色。'},{type:'tool',action:'查了食材库',summary:'五花 500g · 冰糖 40g',detail:'search: 五花肉 -> 1 match\nsearch: 冰糖 -> 1 match',time:'0.9s'}]},
{id:'k3',conv:'cook',sender:'me',text:'要多久？我八点还得出门。'},
{id:'k4',conv:'cook',sender:'assistant',assistant:'cook',merged:true,blocks:[{type:'p',text:'一小时二十分钟，中途别开盖。'},{type:'list',items:['煸肉 8 分钟','炒糖色 40 秒（这步别走开）','加水炖 50 分钟，小火','大火收汁 8 分钟']},{type:'p',text:'七点前一定吃得上。'}]},

{id:'o1',conv:'ops',sender:'me',text:'nginx 一直 502，重启也没用。'},
{id:'o2',conv:'ops',sender:'assistant',assistant:'ops',blocks:[{type:'p',text:'先别看 nginx，**502 是上游挂了**，不是它自己的问题。重启 nginx 只会把连接全掐一遍，上游还是那个上游。'},{type:'tool',action:'读 nginx 错误日志',summary:'upstream timed out 42 次',detail:'tail -n 200 /var/log/nginx/error.log\n2026/12/03 10:41:02 [error] upstream timed out (110) while reading response header from upstream\n2026/12/03 10:41:19 [error] upstream timed out (110) ...\n(共 42 条，全部集中在 10:38-10:44)',time:'0.6s'}]},
{id:'o3',conv:'ops',sender:'me',text:'日志里全是 upstream timed out。'},
{id:'o4',conv:'ops',sender:'assistant',assistant:'ops',blocks:[{type:'p',text:'那就两个可能：**后端卡住了**，或者**后端的并发被占满**。先看进程还在不在。'},{type:'tool',action:'检查后端进程',summary:'php-fpm 进程数 50/50（打满）',detail:'ps -eo comm | grep -c php-fpm  ->  50\nphp-fpm.conf: pm.max_children = 50',time:'0.4s'}]},
{id:'o5',conv:'ops',sender:'me',text:'php-fpm 确实有 50 个，但 CPU 只有 30%。'},
{id:'o6',conv:'ops',sender:'assistant',assistant:'ops',blocks:[{type:'p',text:'CPU 低、进程打满 —— 典型的**进程在等 IO**，不是算不动。八成是数据库慢查询把 worker 全堵住了。'},{type:'list',items:['确认 php-fpm 的 slowlog 有没有在记','看 MySQL 的 processlist 里哪条 SQL 卡得最久','如果是同一条 SQL，先加索引，别急着调 max_children']},{type:'tool',action:'查看 MySQL 慢查询',summary:'1 条 SQL 卡了 38 秒，扫描 240 万行',detail:'SELECT * FROM orders WHERE status=0 AND created_at > ...\nrows_examined: 2412883  rows_sent: 12  Time: 38.2s',time:'1.1s'}]},
{id:'o7',conv:'ops',sender:'me',text:'订单表那个查询，没有索引？'},
{id:'o8',conv:'ops',sender:'assistant',assistant:'ops',blocks:[{type:'p',text:'`orders(status, created_at)` 上没有联合索引，MySQL 只能全表扫。'},{type:'p',text:'**先加索引再调 fpm**，顺序别反——只调 max_children 会把慢查询放大 50 倍。'},{type:'tool',action:'生成索引语句',summary:'ALTER TABLE orders ADD INDEX idx_status_created',detail:'ALTER TABLE orders ADD INDEX idx_status_created (status, created_at);\n-- 预计扫描行数 240 万 -> 1.2 万',time:'0.3s'}]},
{id:'o9',conv:'ops',sender:'me',text:'加了，502 没了。fpm 要不要调大？'},
{id:'o10',conv:'ops',sender:'assistant',assistant:'ops',blocks:[{type:'p',text:'先别调。加索引后如果 worker 不再打满，`max_children=50` 就是合适的。'},{type:'p',text:'**判断标准**：看 fpm 的 `max children reached` 计数还涨不涨。它还涨，才说明是真并发不够；不涨就说明问题一直是那条 SQL。'},{type:'tool',action:'查询 fpm 状态',summary:'max children reached: 0（近 10 分钟）',detail:'curl -s localhost/status?full | grep "max children reached"\nmax children reached: 0',time:'0.2s'},{type:'p',text:'看，不涨了。这次不用改配置。'}]},
{id:'o11',conv:'ops',sender:'me',text:'那我之前那次重启是不是白干了。'},
{id:'o12',conv:'ops',sender:'assistant',assistant:'ops',blocks:[{type:'p',text:'也不算白干，至少排除了 nginx 本身。'},{type:'p',text:'下次遇到 502，顺序记一下：**先看 upstream 日志 → 再看后端进程数 → 再看慢查询**。这三步能覆盖九成的 502。'}]},
{id:'t1',conv:'translator',sender:'me',text:'把这段技术文档翻成中文，要读起来不像机翻。'},
{id:'t2',conv:'translator',sender:'assistant',assistant:'translator',blocks:[{type:'p',text:'翻完了，顺手把三处长句拆开了——原文那种从句套从句直译会很拗口。'}]},

{id:'g1',conv:'group',sender:'me',text:'今晚吃什么？冰箱里只剩五花肉和青椒。'},
{id:'g2',conv:'group',sender:'assistant',assistant:'critic',blocks:[{type:'p',text:'先说好，我不做饭。但我可以负责告诉你这顿饭配什么片子——**《饮食男女》前二十分钟**。'}]},
{id:'g3',conv:'group',sender:'assistant',assistant:'cook',blocks:[{type:'p',text:'我加入讨论了。青椒五花肉，一口锅十五分钟，片子放完正好能吃。'},{type:'tool',action:'查了食材库',summary:'五花 500g · 青椒 3 个',time:'0.7s'}]},
{id:'g4',conv:'group',sender:'assistant',assistant:'ops',blocks:[{type:'p',text:'你们聊，我只提醒一句：**空气炸锅 200℃ 预热 5 分钟**，比烤箱快一倍，别直接贴着炸篮放肉。'}]}
];
