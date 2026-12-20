// Only loaded by the offline test suite. Implements the collection operations under test.
import {collections} from './database.js'
function matches(row,filter){
 return Object.entries(filter).every(([k,v])=>{
  if(k==='$or')return v.some(q=>matches(row,q))
  if(v?.$ne!==undefined)return row[k]!==v.$ne
  if(v?.$lte!==undefined)return row[k]<=v.$lte
  if(v?.$in)return v.$in.includes(row[k])
  if(v?.$gt!==undefined)return row[k]>v.$gt
  return row[k]===v
 })
}
function collection(){
 let rows=[]
 return {
  indexes:[],
  createIndex(keys,options){this.indexes.push({keys,options})},
  insertOne(row){
   if(rows.some(x=>row._id===x._id||(row.name&&x.name===row.name)))throw Object.assign(Error('Duplicate'),{code:11000})
   rows.push({...row})
  },
  findOne(q){const row=rows.find(x=>matches(x,q));return row?{...row}:null},
  find(q){
   let data=rows.filter(x=>matches(x,q))
   return {sort(){data.sort((a,b)=>a.id-b.id);return this},limit(n){data=data.slice(0,n);return this},toArray:()=>data}
  },
  deleteOne(q){const n=rows.length;rows=rows.filter(x=>!matches(x,q));return {deletedCount:n-rows.length}},
  updateMany(q,op){for(const row of rows)if(matches(row,q))Object.assign(row,op.$set)},
  updateOne(q,op){
   const row=rows.find(x=>matches(x,q))
   if(!row)return {modifiedCount:0}
   Object.assign(row,op.$set)
   for(const [k,n] of Object.entries(op.$inc||{}))row[k]=(row[k]||0)+n
   for(const [k,n] of Object.entries(op.$max||{}))row[k]=Math.max(row[k]||0,n)
   return {modifiedCount:1}
  },
  findOneAndUpdate(q,op){this.updateOne(q,op);return this.findOne(q)},
  aggregate([stage]){return {toArray:()=>[{total:this.find(stage.$match).toArray().reduce((s,r)=>s+r.bytes,0)}]}}
 }
}
export async function memory(){return {...await collections(collection),close(){}}}

