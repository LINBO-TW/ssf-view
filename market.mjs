export const today=()=>new Date(Date.now()+28800000).toISOString().slice(0,10).replaceAll('-','')
export const api='https://openapi.taifex.com.tw/v1/',spec='https://www.taifex.com.tw/cht/2/stockLists'
export const links=d=>[api+'DailyMarketReportFut',api+'SingleStockFuturesMargining',api+'SSFLists',spec,api+'ContractAdj','https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL','https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes']
const num=x=>x!=null&&String(x).trim()?Number(String(x).replaceAll(',','')):NaN
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
export async function collect(get){
 const [f,m,l,h,a]=await Promise.all(links('').slice(0,5).map((u,i)=>get(u,i)))
 const day=f[0]?.Date
 check(Array.isArray(l)&&l.every(x=>/^[A-Z0-9]{2,4}$/.test(x.Contract)&&/^[A-Z0-9]{4,8}$/.test(x.StockCode)),'商品格式異常')
 check(/^20\d{6}$/.test(day)&&day<=today()&&f.length>500&&f.every(x=>x.Date===day)&&m.length>100&&m.every(x=>x.Date&&x.Date<=day),'期貨與保證金日期或筆數待確認')
 const urls=links(day),[tw,tp]=await Promise.all([get(urls[5],5),get(urls[6],6,day)])
 const roc=String(Number(day.slice(0,4))-1911)+day.slice(4)
 const stocks=new Map()
 for(const [i,src] of [tw,tp].entries()){
 check(Array.isArray(src)&&src.length>500&&src.every(x=>x.Date===roc||x.Date===day),(i?'上櫃':'上市')+'資料尚未與期貨同日')
 for(const row of src){
 const code=i?row.SecuritiesCompanyCode:row.Code,name=i?row.CompanyName:row.Name
 const [vol,o,hi,lo,p,delta]=(i?[row.TradingShares,row.Open,row.High,row.Low,row.Close,row.Change]:[row.TradeVolume,row.OpeningPrice,row.HighestPrice,row.LowestPrice,row.ClosingPrice,row.Change]).map(num)
 const base=Math.round((p-delta)*1e4)/1e4
 check(typeof code==='string'&&typeof name==='string','現貨格式異動')
 stocks.set(i+code,{code,name:name.trim(),vol:vol/1000,o,hi,lo,p,base})
 }}
 const units=new Map()
 for(const tr of h.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
 const c=Array.from(tr[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi),v=>v[1].replace(/<[^>]*>/g,'').trim())
 if(c[4]?.includes('股票期貨標的'))units.set(c[0]+'F'+c[2],num(c.at(-3)))
 }
 const all=l.filter(x=>/^(上市|上櫃)普通股/.test(x.Type))
 check(all.length>100&&units.size>100&&Array.isArray(a)&&a.length&&new Set(all.map(x=>x.Contract)).size===all.length,'商品或調整公告不完整')
 const month='ContractMonth(Week)',ids=new Set(all.map(x=>x.Contract))
 const daily=f.filter(y=>ids.has(y.Contract)&&y.TradingSession==='一般'&&/^\d{6}$/.test(y[month])&&y[month]>=day.slice(0,6))
 const months=[...new Set(daily.map(y=>y[month]))].sort()
 let front=months[0]
 const first=daily.filter(y=>y[month]===front)
 check(first.length>all.length*.8,'近月資料不完整')
 const rolled=front===day.slice(0,6)&&Number(day.slice(-2))>=15&&first.every(y=>num(y.SettlementPrice)===0)
 if(rolled)front=months[1]
 check(daily.filter(y=>y[month]===front&&num(y.SettlementPrice)>0).length>all.length*.8,'近月結算價待公布')
 const rows=all.map(x=>{
 let id=x.Contract,code=x.StockCode,unit=units.get(id+code),otc=+x.Type.startsWith('上櫃'),s=stocks.get(otc+code)
 let margin=m.find(y=>y.Contract===id&&y.UnderlyingSecurityCode===code),rate=num(margin?.InitialMarginRate?.replace('%',''))
 const q=daily.find(y=>y.Contract===id&&y[month]===front)
 const settle=num(q?.SettlementPrice),qty=num(q?.Volume),oi=num(q?.OpenInterest)
 let issue=!s?'缺現貨':![100,2000].includes(unit)?'規格待核':!(rate>0&&rate<=100)?'保證金待核':!q||q.TradingHalt?.trim()||!(settle>0&&qty>0)?'近月停牌或無有效交易':!(s.vol>0&&s.lo>0&&s.lo<=s.p&&s.p<=s.hi&&s.lo<=s.o&&s.o<=s.hi&&s.base>0)?'現貨停牌或基準不明':''
 const events=a.filter(y=>y.StockId===code&&y.AdjustmentDate>=day).map(y=>y.AdjustmentDate+' '+y.CorporateAction)
 if(events.some(e=>e.startsWith(day)))issue='調整日暫排除'
 return {code,name:x.StockName,...s,id,unit,otc,rate,settle,qty,oi,month:q?.[month],issue,events,amp:s?.base>0?Math.round((s.hi-s.lo)/s.base*1e8)/1e6:null}
 })
 check(rows.filter(x=>!x.issue).length>all.length*.65,'契約比對異常')
 return {day,front,rolled,rows,urls,at:Date.now(),universe:stocks,rateDate:m[0]?.Date||null}
}
export function targetDay(now=Date.now()){
 const x=new Date(now+28800000)
 if(x.getUTCHours()<14)x.setUTCDate(x.getUTCDate()-1)
 while([0,6].includes(x.getUTCDay()))x.setUTCDate(x.getUTCDate()-1)
 return x.toISOString().slice(0,10).replaceAll('-','')
}
export function dated(d){
 const s=d.replace(/(....)(..)(..)/,'$1%2F$2%2F$3'),u=links(d)
 u[0]='https://www.taifex.com.tw/cht/3/futDataDown?down_type=1&commodity_id=all&queryStartDate='+s+'&queryEndDate='+s+'&MarketCode=0'
 u[1]='https://www.taifex.com.tw/cht/5/stockMargining'
 u[5]='https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date='+d+'&type=ALLBUT0999&response=json'
 const roc=String(+d.slice(0,4)-1911)+'/'+d.slice(4,6)+'/'+d.slice(6,8)
 u[6]='https://www.tpex.org.tw/www/zh-tw/afterTrading/otc?date='+roc+'&type=EW&response=json'
 return u
}
export function convert(raw,d){
 const [csv,h,l,s,a,tw,tp]=raw
 const lines=csv.trim().split(/\r?\n/)
 check(lines.shift().startsWith('交易日期,契約,到期月份'),'期貨報表格式異常')
 const f=lines.map(line=>{
 const c=line.split(',').map(x=>x.trim())
 return {Date:c[0].replaceAll('/',''),Contract:c[1],'ContractMonth(Week)':c[2],Volume:c[9],SettlementPrice:c[10],OpenInterest:c[11],TradingHalt:c[16],TradingSession:c[17]}
 })
 const stamp=h.match(/更新日期[：:]\s*(\d{4}\/\d\d\/\d\d)/)?.[1]?.replaceAll('/','')
 check(stamp&&stamp<=d&&f[0]?.Date===d&&tw.date===d,'指定日期行情與保證金未齊')
 const m=[]
 for(const tr of h.split(/<tr\b/i)){
 if(!tr.includes('bond_id_a'))continue
 const cell=key=>tr.match(new RegExp('headers="'+key+'">([^<]+)<'))?.[1].trim()
 m.push({Date:stamp,Contract:cell('bond_id_a'),UnderlyingSecurityCode:cell('commodity_stock_id_a'),InitialMarginRate:cell('bond_rate3')})
 }
 const table=tw.tables.find(t=>t.fields?.[0]==='證券代號'&&t.fields[8]==='收盤價'&&t.fields[2]==='成交股數')
 check(table,'上市報表格式異常')
 const quotes=table.data.map(r=>{
 const sign=r[9].replace(/<[^>]+>/g,'').trim(),delta=num(r[10])
 return {Date:d,Code:r[0],Name:r[1],TradeVolume:r[2],OpeningPrice:r[5],HighestPrice:r[6],LowestPrice:r[7],ClosingPrice:r[8],Change:sign==='-'?-delta:sign==='+'||(!sign&&delta===0)?delta:NaN}
 })
 const tpRows=(Array.isArray(tp)?null:(()=>{
  if(!tp||tp.date!==d||!Array.isArray(tp.tables)||!tp.tables[0])return null
  const t=tp.tables[0],idx=n=>t.fields.findIndex(f=>String(f).trim().startsWith(n))
  const [iC,iN,iP,iCh,iO,iH,iL,iV]=['代號','名稱','收盤','漲跌','開盤','最高','最低','成交股數'].map(idx)
  if([iC,iN,iP,iO,iH,iL,iV].some(i=>i<0))return null
  return t.data.map(r=>({Date:tp.date,SecuritiesCompanyCode:String(r[iC]).trim(),CompanyName:String(r[iN]).trim(),Close:r[iP],Change:r[iCh],Open:r[iO],High:r[iH],Low:r[iL],TradingShares:r[iV]}))
 })())
 return [f,m,l,s,a,quotes,tpRows||tp]
}
export function extraLinks(day){
 const d=day.replace(/(....)(..)(..)/,'$1/$2/$3')
 return ['https://openapi.twse.com.tw/v1/opendata/t187ap03_L','https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O','https://www.twse.com.tw/rwd/zh/fund/T86?date='+day+'&selectType=ALLBUT0999&response=json','https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade?type=Daily&sect=EW&date='+d+'&response=json','https://openapi.twse.com.tw/v1/announcement/punish','https://www.tpex.org.tw/openapi/v1/tpex_cmode','https://www.tpex.org.tw/openapi/v1/tpex_disposal_information',dated(day)[5]]
}
export function validCapital(set,i,day){
 const roc=String(+day.slice(0,4)-1911)+day.slice(4)
 const unique=new Map()
 for(const x of Array.isArray(set)?set:[]){
 if(!x||![roc,day].includes(String(i?x.Date:x.出表日期).replace(/[/-]/g,'')))continue
 const code=String(i?x.SecuritiesCompanyCode:x.公司代號).trim()
 const shares=num(i?x.IssueShares:x['已發行普通股數或TDR原股發行股數'])
 if(!/^\d{4}$/.test(code)||!(shares>0&&Number.isSafeInteger(shares)))continue
 const group=String(i?x.SecuritiesIndustryCode:x.產業別).padStart(2,'0')
 if(unique.has(code)&&unique.get(code).shares!==shares)return []
 unique.set(code,{code,shares,group})
 }
 return [...unique.values()]
}
export function enrich(data,extras,verified){
 const [listed,otc,inst,oi,pun,cm,disp,index]=extras
 const {day,rows,universe}=data,roc=String(+day.slice(0,4)-1911)+day.slice(4)
 const fund=new Map(),blocked=new Map(),cap=new Map(),groups=new Map()
 for(const [i,set] of [listed,otc].entries()){
 if(!Array.isArray(set))continue
 for(const {code,shares,group} of validCapital(set,i,day))cap.set(i+code,{shares,group})
 }
 if(verified)for(const [i,list] of verified.entries())for(const {code,shares,group} of list)cap.set(i+code,{shares,group})
 const bench=index?.date===day?num(index.tables?.[0]?.data?.find(r=>r[0]==='發行量加權股價指數')?.[4]):NaN
 if(inst?.date===day&&inst.fields?.[10]==='投信買賣超股數'&&inst.fields.at(-1)==='三大法人買賣超股數')for(const a of inst.data)fund.set(a[0],{trust:num(a[10]),net:num(a.at(-1))})
 if(oi?.date===day&&oi.tables?.[0]?.fields?.length===24&&oi.tables[0].fields.at(-1).includes('三大法人'))for(const a of oi.tables[0].data)fund.set(a[0],{trust:num(a[13]),net:num(a.at(-1))})
 if(Array.isArray(cm))for(const x of cm)if(x.Date===roc&&[x.PeriodicTrading,x.SuspensionOfTrading].some(t=>/Y|Ｙ|是/.test(t)))blocked.set(x.SecuritiesCompanyCode,'分盤或暫停交易')
 for(const set of [pun,disp])if(Array.isArray(set))for(const x of set){
 const end=String(x.DispositionPeriod||'').replace(/\D/g,'').slice(-7)
 if(x.Date<=roc&&end>=roc&&/撮合|分盤/.test(x.Detail||x.DisposalCondition||''))blocked.set(x.Code||x.SecuritiesCompanyCode,'處置分盤公告 '+x.DispositionPeriod)
 }
 const eligible=[]
 for(const [k,x] of universe){
 const c=cap.get(k)
 if(!c||!(x.p>0&&x.base>0&&x.vol>0))continue
 const pct=+(100*(x.p/x.base-1)).toFixed(7),turnover=100*Math.round(x.vol*1000)/c.shares
 eligible.push({code:x.code,...c,pct,turnover})
 const g=groups.get(c.group)||[];g.push(pct);groups.set(c.group,g)
 }
 const counts=[0,1].map(i=>[...universe].filter(([k,x])=>k.startsWith(String(i))&&cap.has(k)&&x.p>0&&x.base>0&&x.vol>0).length)
 const ready=counts[0]>850&&counts[1]>650
 if(ready)for(const [key,field,sign] of [['pct','upRank',1],['pct','downRank',-1],['turnover','turnRank',1]]){
 eligible.sort((a,b)=>sign*(b[key]-a[key]))
 let rank=1
 eligible.forEach((x,j)=>{if(j&&x[key]!==eligible[j-1][key])rank=j+1;x[field]=rank})
 }
 const map=new Map(eligible.map(x=>[x.code,x]))
 for(const x of rows){
 const s=map.get(x.code),group=groups.get(s?.group)
 if(s)Object.assign(x,s,{sectorAvg:group.reduce((v,w)=>v+w,0)/group.length,sectorN:group.length})
 Object.assign(x,fund.get(x.code)||{})
 if(blocked.has(x.code))x.block=blocked.get(x.code)
 }
 data.screen={counts,n:eligible.length,ready,bench,urls:extraLinks(day),limits:[Array.isArray(pun),Array.isArray(cm)&&Array.isArray(disp)]}
}
