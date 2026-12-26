import { test } from "node:test";
import assert from "node:assert/strict";
import { IDBFactory } from "fake-indexeddb";
import { IndexedDbStorage } from "../../src/storage/indexeddb.ts";
import { NativeSqliteStorage, type NativeInvoke } from "../../src/storage/native.ts";
import type { PortableBundle, StorageAdapter, StoredRecord } from "../../src/storage/types.ts";

/** Contract checks are deliberately shared by the browser store and native bridge. */
async function contract(name: string, make: () => StorageAdapter<{ title: string; regions: string[]; order: number[] }>) {
  await test(name, async () => {
    const store = make(); let notices = 0; const stop=store.subscribe(()=>notices++);
    await store.putBlob("scan-1",new Uint8Array([9,8,7]),"image/jpeg");
    const saved=await store.upsert("doc-1",{title:"Recipe",regions:["r1","r2"],order:[2,1]},["scan-1"]);
    assert.deepEqual((await store.get(saved.id))?.data,{title:"Recipe",regions:["r1","r2"],order:[2,1]});
    assert.deepEqual(await store.getBlob("scan-1"),{bytes:new Uint8Array([9,8,7]),mimeType:"image/jpeg"});
    const before=await store.exportBundle();
    const bad=structuredClone(before); bad.records[0].blobIds=["missing"];
    await assert.rejects(store.importBundle(bad,"replace"));
    const afterBadBlob=await store.exportBundle(); assert.deepEqual(afterBadBlob.records,before.records); assert.deepEqual(afterBadBlob.blobs,before.blobs);
    await assert.rejects(store.importBundle({...before,records:[{id:"bad id",updatedAt:"yesterday",data:{title:"x",regions:[],order:[]}}]},"replace"));
    const afterMalformed=await store.exportBundle(); assert.deepEqual(afterMalformed.records,before.records); assert.deepEqual(afterMalformed.blobs,before.blobs);
    // Updating references then deleting the last record removes its private source blob.
    await store.upsert("doc-1",{title:"Edited",regions:["r2","r1"],order:[1,2]},["scan-1"]);
    assert.equal(await store.remove("doc-1"),true);
    assert.equal(await store.getBlob("scan-1"),null);
    assert.equal(await store.remove("doc-1"),false);
    assert.ok(notices>0); stop();
  });
}

class NativeHarness {
  rows=new Map<string,StoredRecord<{title:string;regions:string[];order:number[]}>>(); blobs=new Map<string,{bytes:number[];mimeType:string}>();
  async invoke(command:string,args:Record<string,unknown>={}):Promise<unknown>{
    if(command==="storage_list")return [...this.rows.values()];
    if(command==="storage_get")return this.rows.get(String(args.id))??null;
    if(command==="storage_upsert"){const r={id:String(args.id),updatedAt:new Date().toISOString(),data:structuredClone(args.data) as {title:string;regions:string[];order:number[]},blobIds:args.blobIds as string[]};this.rows.set(r.id,r);return r;}
    if(command==="storage_remove"){const row=this.rows.get(String(args.id));if(!row)return false;this.rows.delete(row.id);for(const id of row.blobIds??[])if(![...this.rows.values()].some(x=>x.blobIds?.includes(id)))this.blobs.delete(id);return true;}
    if(command==="storage_put_blob"){this.blobs.set(String(args.id),{bytes:args.bytes as number[],mimeType:String(args.mimeType)});return;}
    if(command==="storage_get_blob"){return this.blobs.get(String(args.id))??null;}
    if(command==="storage_export_bundle")return {schemaVersion:1,appId:"messy-handwriting-reader",exportedAt:new Date().toISOString(),records:[...this.rows.values()],blobs:[...this.blobs].map(([id,b])=>({id,mimeType:b.mimeType,base64:Buffer.from(b.bytes).toString("base64")}))};
    if(command==="storage_import_bundle"){const b=args.bundle as PortableBundle<{title:string;regions:string[];order:number[]}>;if(b.records.some(r=>r.blobIds?.some(id=>!b.blobs?.some(x=>x.id===id))))throw new Error("Unavailable blob");const next=args.mode==="replace"?new Map():new Map(this.rows);for(const r of b.records)next.set(r.id,r);this.rows=next;for(const x of b.blobs??[])this.blobs.set(x.id,{bytes:[...Buffer.from(x.base64,"base64")],mimeType:x.mimeType});return b.records.length;}
    throw new Error(`Unknown bridge command: ${command}`);
  }
}
await contract("IndexedDB storage contract",()=>new IndexedDbStorage(new IDBFactory(),`contract-${crypto.randomUUID()}`));
await contract("Native SQLite bridge contract",()=>{const harness=new NativeHarness();const invoke:NativeInvoke=(cmd,args)=>harness.invoke(cmd,args) as never;return new NativeSqliteStorage(invoke);});
