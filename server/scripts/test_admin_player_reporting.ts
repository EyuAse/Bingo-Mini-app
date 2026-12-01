import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { parseHistoryOptions, InvalidHistoryRequest, getPlayerGameHistory, getPlayerGameStats,
  formatHistoryRow, type ReportQuery } from '../services/adminPlayerReporting.ts';
import { createPlayerHistoryHandler } from '../services/adminPlayerHistoryHandler.ts';

const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
const row=(game='Aviator',id=a,at='2026-12-01T08:00:00.123456Z')=>({game,source_id:id,
  created_at:new Date(at),cursor_at:at,stake:'10.25',status:'cashed_out',round_number:'42',slot_index:1,
  multiplier:'2.35',payout:'24.09',real_deducted:'5.25',bonus_deducted:'5.00',cashed_out_at:null});
const res=()=>({code:200,body:null as any,status(n:number){this.code=n;return this;},json(v:any){this.body=v;return this;}});
async function main(){
  let checks=0;
  for(const input of [{limit:'0'},{limit:'51'},{limit:'1.5'},{limit:['2']},{gameType:'aviator'},
    {gameType:['Aviator']},{cursor:'malformed'},{cursor:''},{cursor:'a'.repeat(1025)}]){
    assert.throws(()=>parseHistoryOptions(a,input),InvalidHistoryRequest);checks++;
  }
  assert.throws(()=>parseHistoryOptions('bad-id',{}),InvalidHistoryRequest);
  const calls:{sql:string,params:any[]}[]=[];
  const query:ReportQuery=async(sql,params=[])=>{
    calls.push({sql,params});
    assert.match(sql,/^SELECT/);assert.equal(params[0],a);
    return {rows:sql.includes('COUNT(*)')?[{count:'3'}]:[row(),row('Bingo',b),row('Keno',b)]};
  };
  const page=await getPlayerGameHistory(query,a,parseHistoryOptions(a,{limit:'2'}));
  assert.equal(page.items.length,2);assert.equal(page.totalCount,3);assert.ok(page.nextCursor);
  const options=parseHistoryOptions(a,{limit:'2',cursor:page.nextCursor});
  assert.equal(options.cursor?.at,'2026-12-01T08:00:00.123456Z');
  await getPlayerGameHistory(query,a,options);
  assert.ok(calls.at(-1)?.params.includes(options.cursor?.at));
  assert.match(calls.at(-1)!.sql,/source_id<\$4::uuid/);
  assert.throws(()=>parseHistoryOptions(b,{cursor:page.nextCursor}),InvalidHistoryRequest);
  assert.throws(()=>parseHistoryOptions(a,{gameType:'Aviator',cursor:page.nextCursor}),InvalidHistoryRequest);
  const malformed=JSON.parse(Buffer.from(page.nextCursor,'base64url').toString());
  malformed.at='2026-02-31T08:00:00.123456Z';
  assert.throws(()=>parseHistoryOptions(a,{cursor:Buffer.from(JSON.stringify(malformed)).toString('base64url')}),InvalidHistoryRequest);
  checks+=8;
  const formatted=formatHistoryRow(row());assert.equal(formatted.funding,'mixed');assert.equal(formatted.isBonus,false);
  assert.equal(formatted.payoutAmount,24.09);assert.match(formatted.entryDetail,/Slot 2/);
  assert.equal(formatHistoryRow({...row(),real_deducted:'0',bonus_deducted:'0'}).funding,'unknown');
  for(const status of ['active','refunded','cancelled','unexpected']){
    assert.notEqual(formatHistoryRow({...row(),status,payout:null,multiplier:null}).resultLabel,'Lost');checks++;
  }
  const stats=await getPlayerGameStats(async()=>({rows:[
    {game:'Bingo',history_count:'0',games_count:'0',wins_count:'0',credit_count:'0',stakes:'0',won:'0',net:'0'},
    {game:'Keno',history_count:'1',games_count:'1',wins_count:'0',credit_count:'0',stakes:'10.25',won:'0',net:'-10.25'},
    {game:'Aviator',history_count:'3',games_count:'2',wins_count:'1',credit_count:'1',stakes:'20.25',won:'24.09',net:'3.84'},
    {game:'Unclassified',credit_count:'1',won:'5.50',net:'5.50'}]}),a);
  assert.equal(stats.totalStaked,30.5);assert.equal(stats.totalWon,29.59);assert.equal(stats.netResult,-0.91);
  assert.equal(stats.bingoStats.totalWon,0);assert.equal(stats.unclassifiedWinAmount,5.5);checks++;
  let snapshotCalls=0;
  const handler=createPlayerHistoryHandler(async read=>{snapshotCalls++;return read(async()=>({rows:[]}));});
  let response=res();await handler({params:{id:'bad'},query:{}} as any,response as any);
  assert.equal(response.code,400);assert.equal(snapshotCalls,0);
  response=res();await handler({params:{id:a},query:{}} as any,response as any);assert.equal(response.code,404);
  const success=createPlayerHistoryHandler(async read=>read(async(sql,params)=>{
    assert.match(sql,/^SELECT/);assert.equal(params?.[0],a);
    return {rows:sql.startsWith('SELECT id FROM users')?[{id:a}]:sql.includes('COUNT(*)')?[{count:'1'}]:[row()]};
  }));
  response=res();await success({params:{id:a},query:{gameType:'Aviator'}} as any,response as any);
  assert.equal(response.code,200);assert.equal(response.body.success,true);assert.equal(response.body.items[0].gameType,'Aviator');
  assert.ok(!JSON.stringify(response.body).includes('server_seed'));checks++;
  const broken=createPlayerHistoryHandler(async()=>{throw new Error('private SQL error');});
  const originalError=console.error;console.error=()=>{};
  try{response=res();await broken({params:{id:a},query:{}} as any,response as any);assert.equal(response.code,500);
    assert.ok(!JSON.stringify(response.body).includes('private SQL'));}finally{console.error=originalError;}
  checks+=3;
  // Actual unchanged role middleware with cached player status: no database reads.
  process.env.DATABASE_URL='postgresql://test:test@127.0.0.1:9/report_unit';
  const {requireAdmin,generateToken,markUserActive}=await import('../middleware/auth.ts');
  markUserActive(a);
  for(const [role,expected] of [['player',403],['admin',200],['cashier',200]] as const){
    response=res();let next=false;
    requireAdmin({headers:{authorization:`Bearer ${generateToken({id:a,fullName:'Fixture',role})}`}} as any,response as any,()=>{next=true;});
    assert.equal(response.code,expected);assert.equal(next,expected===200);checks++;
  }
  response=res();requireAdmin({headers:{}} as any,response as any,()=>assert.fail('Unauthenticated admin access'));
  assert.equal(response.code,401);checks++;
  const baseline=JSON.parse(fs.readFileSync(new URL('./fixtures/adminPlayerProtectedBaseline.json',import.meta.url),'utf8'));
  const source=fs.readFileSync('server/routes/admin_players.ts','utf8').replace(/\r\n/g,'\n');
  assert.match(source,/get\('\/:id\/games', requireAdmin, createPlayerHistoryHandler/);
  const routes=[...source.matchAll(/^adminPlayersRouter\.(get|post|patch|put|delete)\('([^']+)'/gm)];
  for(const [index,match] of routes.entries())if(match[1]!=='get'){
    const digest=crypto.createHash('sha256').update(source.slice(match.index,routes[index+1]?.index??source.length)).digest('hex');
    assert.equal(digest,baseline.protectedHandlers[`${match[1].toUpperCase()} ${match[2]}`]);checks++;
  }
  for(const [file,digest] of Object.entries(baseline.files))if(!['server/routes/admin_players.ts','src/components/admin/PlayerAccountsDesk.tsx'].includes(file)){
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n')).digest('hex'),digest,`Protected file ${file}`);checks++;
  }
  console.log(`PASS: ${checks} reporting validation, cursor, authorization, error and isolation checks.`);
}
main().catch(error=>{console.error(error);process.exitCode=1;});
