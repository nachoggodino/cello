//! Host-computed values only. HyperFormula is the single evaluator.
use std::collections::BTreeMap;
use crate::projection::Scalar;

pub type ComputedValues=BTreeMap<(usize,usize,usize),serde_json::Value>;

pub fn scalar(v:&serde_json::Value)->Scalar<'_>{
    match v{
        serde_json::Value::Number(n)=>Scalar::Number(n.as_f64().unwrap()),
        serde_json::Value::Bool(b)=>Scalar::Boolean(*b),
        serde_json::Value::String(s)=>Scalar::Text(std::borrow::Cow::Borrowed(s)),
        _=>Scalar::Blank,
    }
}

pub fn decode(bytes:&[u8])->Result<ComputedValues,&'static str>{
    if bytes.len()>64*1024*1024{return Err("computed snapshot size");}
    let records=serde_json::from_slice::<Vec<serde_json::Value>>(bytes).map_err(|_|"invalid computed snapshot")?;
    if records.len()>1_000_000{return Err("computed cell limit");}
    let mut result=ComputedValues::new();
    for record in records{
        let obj=record.as_object().ok_or("invalid computed record")?;
        let index=|k:&str|obj.get(k).and_then(|v|v.as_u64()).and_then(|n|usize::try_from(n).ok()).ok_or("invalid computed address");
        let address=(index("sheet")?,index("row")?,index("col")?);
        let value=obj.get("value").ok_or("missing value")?;
        if value.is_array()||value.is_object()||value.is_number()&&value.as_f64().is_none_or(|n|!n.is_finite()){return Err("non-scalar computed value");}
        if result.insert(address,value.clone()).is_some(){return Err("duplicate computed address");}
    }
    Ok(result)
}
