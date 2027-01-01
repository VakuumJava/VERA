package main

import "fmt"

//go:noinline
func Mix(x, y uint32) uint32 {
	var scratch [32]byte
	for i := range scratch {
		scratch[i] = byte(i + 1)
	}
	return (x ^ y) + 2*(x&y) + uint32(scratch[x&31])
}

func main() {
	fmt.Println(Mix(0x41, 0x23))
}