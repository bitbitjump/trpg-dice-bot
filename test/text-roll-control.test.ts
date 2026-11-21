import assert from "node:assert/strict";
import test from "node:test";
import { parseTextRollControl, LocalTextRollControl } from "../src/discord/text-roll-control.ts";
import { formatTextRollReply, parseTextRoll, rollTextDice } from "../src/discord/text-roll.ts";
import { TextRollReceiver } from "../text-roll-worker/src/receiver.ts";
import { MemoryGuildDataStore } from "../src/trpg/guild-data-store.ts";
import { DiscordHandlers } from "../src/discord/handlers.ts";
import { SequenceRandomSource } from "../src/rng.ts";

const GUILD="1444374687290495100", CHANNEL="1444380239982497956", OTHER="1444380239982497957", USER="1556983102121844776";
const snowflake=(now:number,n=0)=>(((BigInt(now)-1420070400000n)<<22n)+BigInt(n)).toString();

test("僅整句 .roll open/close 能切換，引用、聊天與多行不觸發",()=>{
 assert.equal(parseTextRollControl(".roll close"),false);
 assert.equal(parseTextRollControl(".roll open"),true);
 for(const line of ["請用 .roll close",".roll close 好了",".roll close\n2d6","> .roll close","`.roll close`","/roll close",".roll closed"])
  assert.equal(parseTextRollControl(line),undefined,line);
});

test("文字骰依參考圖列使用者、原骰式及透明骰值，乘號保持原字元",()=>{
 const request=parseTextRoll("1d3")!;
 assert.equal(formatTextRollReply(USER,"1d3",rollTextDice(request,new SequenceRandomSource([3]))),`<@${USER}>\n1d3：\n3[3] = 3`);
 const repeated=parseTextRoll("2 1d3*5")!;
 const result=formatTextRollReply(USER,"2 1d3*5",rollTextDice(repeated,new SequenceRandomSource([1,3])));
 assert.equal(result,`<@${USER}>\n2 1d3\\*5：\n1# 1[1]\\*5 = 5\n2# 3[3]\\*5 = 15`);
});

test("文字骰開關保存於該伺服器，重建讀取器後仍有效且不干涉其他頻道",async()=>{
 const store=new MemoryGuildDataStore(); const control=new LocalTextRollControl(store);
 await control.setEnabled(GUILD,CHANNEL,false);
 const resumed=new LocalTextRollControl(store);
 assert.equal(await resumed.isEnabled(GUILD,CHANNEL),false);
 assert.equal(await resumed.isEnabled(GUILD,OTHER),true);
 assert.equal(await resumed.isEnabled(OTHER,CHANNEL),true);
 await resumed.setEnabled(GUILD,CHANNEL,true);
 assert.equal(await resumed.isEnabled(GUILD,CHANNEL),true);
});

test("常駐文字骰關閉後仍接受open、維持同頻道順序，重啟後保留關閉",async()=>{
 const now=Date.now(),store=new MemoryGuildDataStore();const replies:string[]=[];
 const make=()=>new TextRollReceiver("dummy",()=>true,async(_t,_c,_id,text)=>{replies.push(text)},()=>now,new LocalTextRollControl(store));
 const event=(content:string,n:number,channel=CHANNEL)=>({id:snowflake(now,n),guild_id:GUILD,channel_id:channel,type:0,author:{id:USER},content});
 let receiver=make();
 await Promise.all([receiver.handle(event(".roll close",1)),receiver.handle(event("1d3",2)),receiver.handle(event(".roll open",3)),receiver.handle(event("1d3",4))]);
 assert.equal(replies.length,3);assert.match(replies[0]!,/已關閉/u);assert.match(replies[1]!,/已開啟/u);assert.match(replies[2]!,/^<@\d+>\n1d3：\n/u);
 await receiver.handle(event(".roll close",5)); receiver=make();
 await receiver.handle(event("1d3",6));assert.equal(replies.length,4);
 await receiver.handle(event("1d3",7,OTHER));assert.equal(replies.length,5);
 await receiver.handle(event(".roll open",8));await receiver.handle(event("1d3",9));assert.equal(replies.length,7);
});

test("機器人、Webhook、不符範圍與重複開關不寫設定或重複回覆",async()=>{
 const now=Date.now();let updates=0,replies=0;
 const receiver=new TextRollReceiver("dummy",(g,c)=>g===GUILD&&c===CHANNEL,async()=>{replies++},()=>now,{isEnabled:async()=>true,setEnabled:async()=>{updates++}});
 const event={id:snowflake(now),guild_id:GUILD,channel_id:CHANNEL,type:0,author:{id:USER},content:".roll close"};
 await receiver.handle({...event,author:{id:USER,bot:true}});await receiver.handle({...event,webhook_id:USER});await receiver.handle({...event,channel_id:OTHER});
 assert.equal(updates,0);await Promise.all([receiver.handle(event),receiver.handle(event)]);assert.equal(updates,1);assert.equal(replies,1);
});

test("Render本機模式可切換，雲端模式不搶處理 .roll 開關，Slash骰照常",async()=>{
 const store=new MemoryGuildDataStore(),control=new LocalTextRollControl(store);const bodies:any[]=[];let activity=0;
 const features={hasNoteCapture:()=>false,handle:async()=>false};
 const make=(cloud=false)=>new DiscordHandlers("dummy",USER,{} as never,{} as never,{} as never,features as never,undefined,undefined,undefined,undefined,undefined,new Set(),()=>cloud,undefined,undefined,undefined,undefined,control);
 const original=globalThis.fetch;globalThis.fetch=async(_url,options)=>{bodies.push(JSON.parse(String(options?.body??"{}")));return Response.json({id:"reply"})};
 const event={id:"message",guild_id:GUILD,channel_id:CHANNEL,type:0,author:{id:USER},content:".roll close"};
 try {
  const handlers=make();await handlers.dispatch("MESSAGE_CREATE",event);await handlers.dispatch("MESSAGE_CREATE",{...event,content:"1d3"},()=>{activity++});
  assert.equal(bodies.length,1);assert.equal(activity,0);
  await handlers.dispatch("MESSAGE_CREATE",{...event,content:".roll open"});await handlers.dispatch("MESSAGE_CREATE",{...event,content:"1d3"});assert.equal(bodies.length,3);
  await make(true).dispatch("MESSAGE_CREATE",event);assert.equal(bodies.length,3);
  await control.setEnabled(GUILD,CHANNEL,false);
  await handlers.dispatch("INTERACTION_CREATE",{id:"slash",token:"test",type:2,guild_id:GUILD,channel_id:CHANNEL,member:{user:{id:USER}},data:{name:"r",options:[{name:"expression",type:3,value:"1d3"}]}});
  assert.match(bodies.at(-1).data.content,/\[\d\] = \d/u);
 } finally {globalThis.fetch=original}
});
