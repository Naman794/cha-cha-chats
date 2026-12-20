// Queries use ? only as bind markers. Keep timestamps as safe JS millisecond integers.
export function postgresSQL(sql){
 let i=0
 return sql.replaceAll('?',()=>'$'+(++i))
}
export async function connect(url,file,testing=false){
 const id=url?'serial primary key':'integer primary key autoincrement'
 const schema=`
 create table if not exists users(id text primary key,name text unique,pic text,pub text,salt text,pin bytea,fail integer default 0,retry bigint default 0);
 create table if not exists sessions(token text primary key,u text,until bigint,access bigint default 0);
 create table if not exists pairs(k text primary key,a text,b text,ok integer default 0);
 create table if not exists msgs(id ${id},k text,a text,t bigint,body bytea);
 create index if not exists timeline on msgs(k,id);
 create index if not exists expiry on msgs(t);
 create index if not exists sender_time on msgs(a,t);`
 if(!url){
  const {DatabaseSync}=await import('node:sqlite')
  const db=new DatabaseSync(file)
  db.exec('pragma secure_delete=on;'+schema)
  return {
   one:(q,...p)=>db.prepare(q).get(...p),
   all:(q,...p)=>db.prepare(q).all(...p),
   run:(q,...p)=>db.prepare(q).run(...p).changes,
   close:()=>db.close()
  }
 }
 const {default:pg}=await import('pg')
 const target=new URL(url)
 if(!['postgres:','postgresql:'].includes(target.protocol))throw Error('Expected a PostgreSQL DATABASE_URL')
 target.searchParams.set('sslmode','verify-full')
 const pool=new pg.Pool({connectionString:target.href,max:5,connectionTimeoutMillis:20000,idleTimeoutMillis:15000})
 pool.on('error',e=>console.error('Idle PostgreSQL connection failed',e.code))
 // Test with a dedicated direct session and temporary tables, never production tables.
 const client=testing?await pool.connect():pool
 await client.query(testing?schema.replaceAll('create table if not exists','create temporary table'):schema)
 const query=(q,p)=>client.query(postgresSQL(q),p)
 const all=async(q,...p)=>{
  const {rows}=await query(q,p)
  for(const row of rows)for(const key of ['t','retry','access','until','n']){
   if(Object.hasOwn(row,key))row[key]=Number(row[key])
  }
  return rows
 }
 return {all,one:async(...args)=>(await all(...args))[0],
  run:async(q,...p)=>(await query(q,p)).rowCount,close:()=>{if(testing)client.release(true);return pool.end()}}
}
