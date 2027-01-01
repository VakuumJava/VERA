local vera = {}
function vera.rol8(v, n)
  v = v & 255
  n = n % 8
  return ((v << n) | (v >> ((8 - n) % 8))) & 255
end
function vera.ror8(v, n)
  return vera.rol8(v, -n)
end
function vera.xor_bytes(s, key)
  return (s:gsub(".", function(c) return string.char(c:byte() ~ key) end))
end
return vera
