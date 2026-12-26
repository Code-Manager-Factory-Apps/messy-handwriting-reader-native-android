//! Private durable tier-1 storage. The Tauri command layer can wrap these methods;
//! keeping the connection and private blob directory here avoids UI-side SQL.
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{collections::{HashMap, HashSet}, fs, path::{Path, PathBuf}, sync::Mutex, time::{SystemTime, UNIX_EPOCH}};

const SCHEMA: &str = include_str!("../../migrations/001_private_storage.sql");
const APP_ID: &str = "messy-handwriting-reader";
const SCHEMA_VERSION: u32 = 1;

#[derive(Clone, Debug, Serialize, Deserialize)] #[serde(rename_all="camelCase")]
pub struct StoredRecord { pub id: String, pub updated_at: String, pub data: serde_json::Value, #[serde(default, skip_serializing_if="Vec::is_empty")] pub blob_ids: Vec<String> }
#[derive(Clone, Debug, Serialize, Deserialize)] #[serde(rename_all="camelCase")]
pub struct PortableBlob { pub id: String, pub mime_type: String, pub base64: String }
#[derive(Clone, Debug, Serialize, Deserialize)] #[serde(rename_all="camelCase")]
pub struct PortableBundle { pub schema_version: u32, pub app_id: String, pub exported_at: String, pub records: Vec<StoredRecord>, #[serde(default)] pub blobs: Vec<PortableBlob> }

pub struct PrivateStorage { conn: Mutex<Connection>, blob_dir: PathBuf }
impl PrivateStorage {
    /// `app_data_dir` must be Tauri's private app data directory (not a shared cache).
    pub fn open(app_data_dir: &Path) -> Result<Self, String> {
        fs::create_dir_all(app_data_dir).map_err(err)?;
        let db_path = app_data_dir.join("reader-private.sqlite3");
        let conn = Connection::open(db_path).map_err(err)?;
        conn.pragma_update(None, "foreign_keys", "ON").map_err(err)?;
        conn.execute_batch(SCHEMA).map_err(err)?;
        let blob_dir = app_data_dir.join("private-blobs"); fs::create_dir_all(&blob_dir).map_err(err)?;
        Ok(Self { conn: Mutex::new(conn), blob_dir })
    }
    pub fn list(&self) -> Result<Vec<StoredRecord>, String> {
        let conn = self.conn.lock().map_err(err)?; let mut stmt=conn.prepare("SELECT id, updated_at, data_json FROM storage_records ORDER BY updated_at DESC, id").map_err(err)?;
        let rows=stmt.query_map([], |r| Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?))).map_err(err)?;
        let mut out=Vec::new(); for row in rows { let (id,updated_at,json)=row.map_err(err)?; let blob_ids=read_blob_ids(&conn,&id)?; out.push(StoredRecord{id,updated_at,data:serde_json::from_str(&json).map_err(err)?,blob_ids}); } Ok(out)
    }
    pub fn get(&self, id: &str) -> Result<Option<StoredRecord>, String> { validate_id(id)?; Ok(self.list()?.into_iter().find(|r|r.id==id)) }
    pub fn upsert(&self, id:&str, data:serde_json::Value, blob_ids:Vec<String>) -> Result<StoredRecord,String> {
        validate_id(id)?; for b in &blob_ids { validate_id(b)?; if !self.blob_path(b).is_file() { return Err("Referenced private blob is missing".into()); } }
        let now=timestamp(); let mut conn=self.conn.lock().map_err(err)?; let tx=conn.transaction().map_err(err)?;
        let old=read_blob_ids(&tx,id)?; tx.execute("INSERT INTO storage_records(id,updated_at,data_json) VALUES(?1,?2,?3) ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at,data_json=excluded.data_json",params![id,now,serde_json::to_string(&data).map_err(err)?]).map_err(err)?;
        tx.execute("DELETE FROM storage_record_blobs WHERE record_id=?1",[id]).map_err(err)?; for b in &blob_ids { tx.execute("INSERT INTO storage_record_blobs(record_id,blob_id) VALUES(?1,?2)",params![id,b]).map_err(err)?; }
        tx.commit().map_err(err)?; drop(conn); self.cleanup(old)?; Ok(StoredRecord{id:id.into(),updated_at:now,data,blob_ids})
    }
    pub fn remove(&self,id:&str)->Result<bool,String>{ validate_id(id)?; let mut conn=self.conn.lock().map_err(err)?; let tx=conn.transaction().map_err(err)?; let old=read_blob_ids(&tx,id)?; let n=tx.execute("DELETE FROM storage_records WHERE id=?1",[id]).map_err(err)?; tx.commit().map_err(err)?; drop(conn); if n>0 {self.cleanup(old)?;} Ok(n>0) }
    pub fn put_blob(&self,id:&str,bytes:&[u8],mime_type:&str)->Result<(),String>{ validate_id(id)?; if mime_type.len()>200 || !mime_type.contains('/') {return Err("Invalid MIME type".into())} let dest=self.blob_path(id); if dest.exists() { return Ok(()); } let tmp=self.blob_dir.join(format!(".{}.{}.tmp",id,timestamp())); fs::write(&tmp,bytes).map_err(err)?; fs::rename(&tmp,&dest).map_err(err)?; let conn=self.conn.lock().map_err(err)?; conn.execute("INSERT OR IGNORE INTO storage_blobs(id,mime_type) VALUES(?1,?2)",params![id,mime_type]).map_err(err)?; Ok(()) }
    pub fn get_blob(&self,id:&str)->Result<Option<(Vec<u8>,String)>,String>{validate_id(id)?; let p=self.blob_path(id); if !p.exists(){return Ok(None)}; let bytes=fs::read(p).map_err(err)?; let conn=self.conn.lock().map_err(err)?; let mime:String=conn.query_row("SELECT mime_type FROM storage_blobs WHERE id=?1",[id],|r|r.get(0)).optional().map_err(err)?.unwrap_or_else(||"application/octet-stream".into()); Ok(Some((bytes,mime))) }
    pub fn export_bundle(&self)->Result<PortableBundle,String>{ let records=self.list()?; let mut ids=HashSet::new(); for r in &records {ids.extend(r.blob_ids.iter().cloned());} let mut blobs=Vec::new(); for id in ids { let (bytes,mime_type)=self.get_blob(&id)?.ok_or("Referenced private blob is missing")?; blobs.push(PortableBlob{id,mime_type,base64:base64::Engine::encode(&base64::engine::general_purpose::STANDARD,bytes)}); }
      Ok(PortableBundle{schema_version:SCHEMA_VERSION,app_id:APP_ID.into(),exported_at:timestamp(),records,blobs}) }
    pub fn import_bundle(&self,b:PortableBundle,replace:bool)->Result<usize,String>{ validate_bundle(&b)?; let mut decoded=HashMap::new(); for blob in &b.blobs {decoded.insert(blob.id.clone(),base64::Engine::decode(&base64::engine::general_purpose::STANDARD,&blob.base64).map_err(err)?);}
      let existing={ let conn=self.conn.lock().map_err(err)?; all_blob_ids(&conn)? }; for r in &b.records { for id in &r.blob_ids {if !decoded.contains_key(id)&&!( !replace && existing.contains(id)){return Err("Bundle references an unavailable blob".into())}}}
      // Blob IDs are immutable. Stage absent blobs before the record transaction.
      for blob in &b.blobs {if !self.blob_path(&blob.id).exists(){self.put_blob(&blob.id,&decoded[&blob.id],&blob.mime_type)?;}}
      let mut conn=self.conn.lock().map_err(err)?; let tx=conn.transaction().map_err(err)?;
      if replace {tx.execute("DELETE FROM storage_records",[]).map_err(err)?;}
      for r in &b.records {tx.execute("INSERT INTO storage_records(id,updated_at,data_json) VALUES(?1,?2,?3) ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at,data_json=excluded.data_json",params![r.id,r.updated_at,serde_json::to_string(&r.data).map_err(err)?]).map_err(err)?; tx.execute("DELETE FROM storage_record_blobs WHERE record_id=?1",[&r.id]).map_err(err)?; for id in &r.blob_ids {tx.execute("INSERT INTO storage_record_blobs(record_id,blob_id) VALUES(?1,?2)",params![r.id,id]).map_err(err)?;}}
      tx.commit().map_err(err)?; drop(conn); self.cleanup(decoded.keys().cloned().chain(existing))?; Ok(b.records.len()) }
    fn blob_path(&self,id:&str)->PathBuf {self.blob_dir.join(id)}
    fn cleanup(&self,ids:impl IntoIterator<Item=String>)->Result<(),String>{let conn=self.conn.lock().map_err(err)?; for id in ids {let used:i64=conn.query_row("SELECT count(*) FROM storage_record_blobs WHERE blob_id=?1",[&id],|r|r.get(0)).map_err(err)?; if used==0 {let p=self.blob_path(&id); if p.exists(){fs::remove_file(p).map_err(err)?;} conn.execute("DELETE FROM storage_blobs WHERE id=?1",[&id]).map_err(err)?;}} Ok(())}
}
fn read_blob_ids(conn:&Connection,id:&str)->Result<Vec<String>,String>{let mut s=conn.prepare("SELECT blob_id FROM storage_record_blobs WHERE record_id=?1 ORDER BY blob_id").map_err(err)?; let rows=s.query_map([id],|r|r.get(0)).map_err(err)?; let mut v=Vec::new(); for x in rows{v.push(x.map_err(err)?)} Ok(v)}
fn all_blob_ids(conn:&Connection)->Result<HashSet<String>,String>{let mut s=conn.prepare("SELECT DISTINCT blob_id FROM storage_record_blobs").map_err(err)?;let rows=s.query_map([],|r|r.get(0)).map_err(err)?;let mut v=HashSet::new();for x in rows{v.insert(x.map_err(err)?);}Ok(v)}
fn validate_bundle(b:&PortableBundle)->Result<(),String>{if b.schema_version!=SCHEMA_VERSION||b.app_id!=APP_ID||b.records.len()>100_000{return Err("Unsupported or malformed storage bundle".into())} let mut ids=HashSet::new();for r in &b.records{validate_id(&r.id)?;if !ids.insert(&r.id)||chrono_check(&r.updated_at).is_err(){return Err("Malformed record in storage bundle".into())}for id in &r.blob_ids{validate_id(id)?;}}let mut blobs=HashSet::new();for x in &b.blobs{validate_id(&x.id)?;if !blobs.insert(&x.id)||x.mime_type.len()>200{return Err("Malformed blob in storage bundle".into())}base64::Engine::decode(&base64::engine::general_purpose::STANDARD,&x.base64).map_err(err)?;}Ok(())}
fn validate_id(id:&str)->Result<(),String>{if id.is_empty()||id.len()>200||!id.bytes().all(|c|c.is_ascii_alphanumeric()||b"._:-".contains(&c)){Err("Invalid storage ID".into())}else{Ok(())}}
fn timestamp()->String{let d=SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();let days=(d.as_secs()/86400) as i64;let sec=(d.as_secs()%86400) as u32;let z=days+719468;let era=if z>=0{z}else{z-146096}/146097;let doe=(z-era*146097) as u32;let yoe=(doe-doe/1460+doe/36524-doe/146096)/365;let mut year=yoe as i64+era*400;let doy=doe-(365*yoe+yoe/4-yoe/100);let mp=(5*doy+2)/153;let day=doy-(153*mp+2)/5+1;let month=(mp as i32+if mp<10{3}else{-9}) as u32;if month<=2{year+=1;}format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",sec/3600,(sec%3600)/60,sec%60,d.subsec_millis())}
fn chrono_check(s:&str)->Result<(),()>{if s.len()<10||!s.contains('T'){Err(())}else{Ok(())}}
fn err(e:impl std::fmt::Display)->String{e.to_string()}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn edits_regions_and_order_survive_reopen_and_delete_cleans_last_blob_ref() {
        let dir=std::env::temp_dir().join(format!("reader-storage-{}",timestamp()));
        let store=PrivateStorage::open(&dir).unwrap();
        store.put_blob("image-a", &[1,2,3], "image/jpeg").unwrap();
        store.upsert("doc-a",serde_json::json!({"title":"Edited","regions":["r2","r1"],"order":[2,1]}),vec!["image-a".into()]).unwrap();
        drop(store);
        let store=PrivateStorage::open(&dir).unwrap();
        let row=store.get("doc-a").unwrap().unwrap();
        assert_eq!(row.data["regions"],serde_json::json!(["r2","r1"]));
        assert_eq!(row.data["order"],serde_json::json!([2,1]));
        assert_eq!(row.blob_ids,vec!["image-a"]);
        assert!(store.remove("doc-a").unwrap());
        assert!(store.get_blob("image-a").unwrap().is_none());
        let _=fs::remove_dir_all(dir);
    }
    #[test]
    fn simulated_sqlite_quota_failure_rolls_back_replace_import() {
        let dir=std::env::temp_dir().join(format!("reader-storage-quota-{}",timestamp()));
        let store=PrivateStorage::open(&dir).unwrap();
        store.upsert("doc-a",serde_json::json!({"title":"Prior"}),vec![]).unwrap();
        { let conn=store.conn.lock().unwrap(); conn.execute_batch("CREATE TRIGGER force_quota BEFORE INSERT ON storage_records WHEN NEW.id='doc-b' BEGIN SELECT RAISE(ABORT, 'quota exceeded'); END;").unwrap(); }
        let bundle=PortableBundle{schema_version:SCHEMA_VERSION,app_id:APP_ID.into(),exported_at:timestamp(),records:vec![StoredRecord{id:"doc-b".into(),updated_at:timestamp(),data:serde_json::json!({"title":"Replacement"}),blob_ids:vec![]}],blobs:vec![]};
        assert!(store.import_bundle(bundle,true).is_err());
        assert_eq!(store.get("doc-a").unwrap().unwrap().data["title"],"Prior");
        assert!(store.get("doc-b").unwrap().is_none());
        let _=fs::remove_dir_all(dir);
    }
    #[test]
    fn malformed_import_does_not_replace_previous_records() {
        let dir=std::env::temp_dir().join(format!("reader-storage-import-{}",timestamp()));
        let store=PrivateStorage::open(&dir).unwrap();
        store.upsert("doc-a",serde_json::json!({"title":"Kept"}),vec![]).unwrap();
        let mut bad=PortableBundle{schema_version:SCHEMA_VERSION,app_id:APP_ID.into(),exported_at:timestamp(),records:vec![StoredRecord{id:"bad id".into(),updated_at:timestamp(),data:serde_json::json!({"title":"Bad"}),blob_ids:vec![]}],blobs:vec![]};
        assert!(store.import_bundle(bad.clone(),true).is_err());
        bad.records[0].id="doc-b".into(); bad.records[0].blob_ids=vec!["absent-image".into()];
        assert!(store.import_bundle(bad,true).is_err());
        assert_eq!(store.get("doc-a").unwrap().unwrap().data["title"],"Kept");
        let _=fs::remove_dir_all(dir);
    }
}
