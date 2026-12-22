const {Pool}=require('pg'),{randomBytes,createHash,timingSafeEqual}=require('node:crypto')
let pool
const digest=s=>createHash('sha256').update(s).digest()
const clean=(s,n=250)=>typeof s==='string'?s.trim().slice(0,n):''
module.exports=async(req,res)=>{
res.setHeader('Cache-Control','private, no-store')
const send=(code,obj={})=>res.status(code).json(obj)
if(req.method!=='POST'||!req.headers['content-type']?.startsWith('application/json'))return send(405)
const {RM_PORTAL_DATABASE_URL:db,RM_PORTAL_ADMIN_KEY:secret}=process.env
if(!db||!secret||secret.length<32)return send(503)
const b=req.body||{},key=clean(req.headers.authorization,128).replace(/^Bearer /,'')
if(!key||key.length<32)return send(401)
const admin=timingSafeEqual(digest(key),digest(secret)),id=admin?clean(b.id,64):digest(key).toString('hex')
if(!admin&&!['get','form','progress'].includes(b.op))return send(403)
try{
pool ||= new Pool({connectionString:db,max:2,connectionTimeoutMillis:5000})
const sql=(s,v)=>pool.query(s,v).then(x=>x.rows)
await sql('CREATE TABLE IF NOT EXISTS rm_jornada (id text PRIMARY KEY, data jsonb NOT NULL, version integer NOT NULL DEFAULT 1)')
if(admin&&b.op==='list')return send(200,await sql('SELECT * FROM rm_jornada ORDER BY id'))
if(admin&&b.op==='invite'){
if(b.paid!==true||!clean(b.name,60))return send(400)
const token=randomBytes(32).toString('hex'),uid=digest(token).toString('hex')
await sql('INSERT INTO rm_jornada(id,data) VALUES($1,$2)',[uid,JSON.stringify({name:clean(b.name,60),created:new Date().toISOString(),done:[]})])
return send(201,{token})}
let row=(await sql('SELECT * FROM rm_jornada WHERE id=$1',[id]))[0]
if(!row)return send(401)
if(b.op==='get')return send(200,{data:row.data,version:row.version})
let d=row.data
if(b.op==='form'&&!admin&&!d.plan){
if(!clean(b.goal)||b.consent!==true)return send(400)
d.form={goal:clean(b.goal),spend:clean(b.spend,60),cards:clean(b.cards),points:clean(b.points),question:clean(b.question),at:new Date().toISOString()}
}else if(b.op==='plan'&&admin&&d.form){
let tasks=Array.isArray(b.tasks)?b.tasks.map(t=>clean(t)).filter(Boolean).slice(0,30):[]
if(!tasks.length||![60,90].includes(b.days)||!/^\d{4}-\d\d-\d\d$/.test(b.start)||isNaN(Date.parse(b.start)))return send(400)
d.done=tasks.map((t,i)=>d.plan?.tasks[i]===t&&d.done[i]===true)
d.plan={tasks,days:b.days,start:b.start,terms:clean(b.terms,800)}
}else if(b.op==='progress'&&!admin&&d.plan&&Array.isArray(b.done)){
d.done=d.plan.tasks.map((_,i)=>b.done[i]===true)
d.note=clean(b.note,500)
}else return send(400)
const saved=await sql('UPDATE rm_jornada SET data=$1, version=version+1 WHERE id=$2 AND version=$3 RETURNING version',[JSON.stringify(d),id,b.version])
return saved.length?send(200,{version:saved[0].version,data:d}):send(409)
}catch{return send(503)}
}