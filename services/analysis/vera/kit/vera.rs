#![allow(dead_code)]
pub fn rol8(x: u8, n: u32) -> u8 { x.rotate_left(n) }
pub fn ror8(x: u8, n: u32) -> u8 { x.rotate_right(n) }
pub fn xor_bytes(data: &[u8], mask: u8) -> Vec<u8> {
    data.iter().map(|v| v ^ mask).collect()
}
