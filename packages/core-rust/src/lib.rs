//! Cello's experimental native core. The canonical parser and source-map
//! document are shared by all native and WASM consumers.
#[derive(Clone, Copy, Debug)]
pub enum Layout {
    Compact,
    Pretty,
}

pub mod command;
pub mod computed;
pub mod document;
pub mod foreign;
mod formula;
pub mod incremental;
mod history;
pub mod projection;
pub mod render;
pub mod retained;
mod row_blocks;
pub mod semantic;
pub mod views;
#[cfg(target_arch = "wasm32")]
mod wasm_memory;
#[cfg(all(target_arch = "wasm32", not(feature = "standalone-projection")))]
mod wasm;
#[cfg(all(target_arch = "wasm32", feature = "standalone-projection"))]
mod projection_wasm;
