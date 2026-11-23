// ============================================================================
// SpaceFibre 8B/10B code groups
// Source: ECSS-E-ST-50-11C clause 5.3.2, Tables 5-1 and 5-2
//
// Bit convention:
//   The tables are written as  abcdei fghj  (a = first bit transmitted).
//   Clause 5.4.2c requires the least significant bit of the 10-bit symbol
//   to be transmitted first, so symbol[0] = a and symbol[9] = j.
//   Each macro literal is written MSB..LSB as 10'b{j,h,g,f,i,e,d,c,b,a}.
//   If the deserialiser presents the first received bit as bit 9, reverse
//   the vector before comparing with these macros.
//
// Naming:
//   SF_8B10B_D<x>_<y>_RDN / _RDP   data character Dx.y, RD- / RD+ column
//   SF_8B10B_K<x>_<y>_RDN / _RDP   control character Kx.y
//   Macros whose RDN and RDP values are equal are marked 'neutral'.
//   (A neutral 5B/6B sub-block does not by itself make the whole 10-bit
//   code identical in both columns.)
//   D17.7, D18.7 and D20.7 use the A7 alternate code (0111/1000) in the
//   normal RDN/RDP macros, because the primary code would create a false
//   comma sequence.  Their *_ALT macros give the primary 1110/0001 code.
//   Other Dx.7 characters use the primary code and have no *_ALT macro,
//   because 0111/1000 is reserved for the K.x.7 control characters.
//   K0.0 is an invalid symbol and has no code macro.
//
// Character value: {is_k, data[7:0]}, data = D/K code byte.
//
// Encoder use: select the _RDN macro when the current running disparity
// is negative, the _RDP macro when it is positive, and update the running
// disparity from the selected code.  Neutral codes give the same value for
// both columns.  This file supplies the code groups, not the RD state.
// ============================================================================
`ifndef SF_8B10B_DEFS_VH
`define SF_8B10B_DEFS_VH

`define SF_8B10B_SYMBOL_W 10
`define SF_8B10B_CHAR_W   9

// D/K code byte constructor: data = {y[2:0], x[4:0]}
`define SF_DCODE(x,y) ((((y) & 3'h7) << 5) | ((x) & 5'h1F))
`define SF_KCODE(x,y) `SF_DCODE(x,y)

// Named 8-bit D codes (Dx.y)
`define SF_D0_0 8'h00
`define SF_D0_1 8'h20
`define SF_D0_2 8'h40
`define SF_D0_3 8'h60
`define SF_D0_4 8'h80
`define SF_D0_5 8'hA0
`define SF_D0_6 8'hC0
`define SF_D0_7 8'hE0
`define SF_D1_0 8'h01
`define SF_D1_1 8'h21
`define SF_D1_2 8'h41
`define SF_D1_3 8'h61
`define SF_D1_4 8'h81
`define SF_D1_5 8'hA1
`define SF_D1_6 8'hC1
`define SF_D1_7 8'hE1
`define SF_D2_0 8'h02
`define SF_D2_1 8'h22
`define SF_D2_2 8'h42
`define SF_D2_3 8'h62
`define SF_D2_4 8'h82
`define SF_D2_5 8'hA2
`define SF_D2_6 8'hC2
`define SF_D2_7 8'hE2
`define SF_D3_0 8'h03
`define SF_D3_1 8'h23
`define SF_D3_2 8'h43
`define SF_D3_3 8'h63
`define SF_D3_4 8'h83
`define SF_D3_5 8'hA3
`define SF_D3_6 8'hC3
`define SF_D3_7 8'hE3
`define SF_D4_0 8'h04
`define SF_D4_1 8'h24
`define SF_D4_2 8'h44
`define SF_D4_3 8'h64
`define SF_D4_4 8'h84
`define SF_D4_5 8'hA4
`define SF_D4_6 8'hC4
`define SF_D4_7 8'hE4
`define SF_D5_0 8'h05
`define SF_D5_1 8'h25
`define SF_D5_2 8'h45
`define SF_D5_3 8'h65
`define SF_D5_4 8'h85
`define SF_D5_5 8'hA5
`define SF_D5_6 8'hC5
`define SF_D5_7 8'hE5
`define SF_D6_0 8'h06
`define SF_D6_1 8'h26
`define SF_D6_2 8'h46
`define SF_D6_3 8'h66
`define SF_D6_4 8'h86
`define SF_D6_5 8'hA6
`define SF_D6_6 8'hC6
`define SF_D6_7 8'hE6
`define SF_D7_0 8'h07
`define SF_D7_1 8'h27
`define SF_D7_2 8'h47
`define SF_D7_3 8'h67
`define SF_D7_4 8'h87
`define SF_D7_5 8'hA7
`define SF_D7_6 8'hC7
`define SF_D7_7 8'hE7
`define SF_D8_0 8'h08
`define SF_D8_1 8'h28
`define SF_D8_2 8'h48
`define SF_D8_3 8'h68
`define SF_D8_4 8'h88
`define SF_D8_5 8'hA8
`define SF_D8_6 8'hC8
`define SF_D8_7 8'hE8
`define SF_D9_0 8'h09
`define SF_D9_1 8'h29
`define SF_D9_2 8'h49
`define SF_D9_3 8'h69
`define SF_D9_4 8'h89
`define SF_D9_5 8'hA9
`define SF_D9_6 8'hC9
`define SF_D9_7 8'hE9
`define SF_D10_0 8'h0A
`define SF_D10_1 8'h2A
`define SF_D10_2 8'h4A
`define SF_D10_3 8'h6A
`define SF_D10_4 8'h8A
`define SF_D10_5 8'hAA
`define SF_D10_6 8'hCA
`define SF_D10_7 8'hEA
`define SF_D11_0 8'h0B
`define SF_D11_1 8'h2B
`define SF_D11_2 8'h4B
`define SF_D11_3 8'h6B
`define SF_D11_4 8'h8B
`define SF_D11_5 8'hAB
`define SF_D11_6 8'hCB
`define SF_D11_7 8'hEB
`define SF_D12_0 8'h0C
`define SF_D12_1 8'h2C
`define SF_D12_2 8'h4C
`define SF_D12_3 8'h6C
`define SF_D12_4 8'h8C
`define SF_D12_5 8'hAC
`define SF_D12_6 8'hCC
`define SF_D12_7 8'hEC
`define SF_D13_0 8'h0D
`define SF_D13_1 8'h2D
`define SF_D13_2 8'h4D
`define SF_D13_3 8'h6D
`define SF_D13_4 8'h8D
`define SF_D13_5 8'hAD
`define SF_D13_6 8'hCD
`define SF_D13_7 8'hED
`define SF_D14_0 8'h0E
`define SF_D14_1 8'h2E
`define SF_D14_2 8'h4E
`define SF_D14_3 8'h6E
`define SF_D14_4 8'h8E
`define SF_D14_5 8'hAE
`define SF_D14_6 8'hCE
`define SF_D14_7 8'hEE
`define SF_D15_0 8'h0F
`define SF_D15_1 8'h2F
`define SF_D15_2 8'h4F
`define SF_D15_3 8'h6F
`define SF_D15_4 8'h8F
`define SF_D15_5 8'hAF
`define SF_D15_6 8'hCF
`define SF_D15_7 8'hEF
`define SF_D16_0 8'h10
`define SF_D16_1 8'h30
`define SF_D16_2 8'h50
`define SF_D16_3 8'h70
`define SF_D16_4 8'h90
`define SF_D16_5 8'hB0
`define SF_D16_6 8'hD0
`define SF_D16_7 8'hF0
`define SF_D17_0 8'h11
`define SF_D17_1 8'h31
`define SF_D17_2 8'h51
`define SF_D17_3 8'h71
`define SF_D17_4 8'h91
`define SF_D17_5 8'hB1
`define SF_D17_6 8'hD1
`define SF_D17_7 8'hF1
`define SF_D18_0 8'h12
`define SF_D18_1 8'h32
`define SF_D18_2 8'h52
`define SF_D18_3 8'h72
`define SF_D18_4 8'h92
`define SF_D18_5 8'hB2
`define SF_D18_6 8'hD2
`define SF_D18_7 8'hF2
`define SF_D19_0 8'h13
`define SF_D19_1 8'h33
`define SF_D19_2 8'h53
`define SF_D19_3 8'h73
`define SF_D19_4 8'h93
`define SF_D19_5 8'hB3
`define SF_D19_6 8'hD3
`define SF_D19_7 8'hF3
`define SF_D20_0 8'h14
`define SF_D20_1 8'h34
`define SF_D20_2 8'h54
`define SF_D20_3 8'h74
`define SF_D20_4 8'h94
`define SF_D20_5 8'hB4
`define SF_D20_6 8'hD4
`define SF_D20_7 8'hF4
`define SF_D21_0 8'h15
`define SF_D21_1 8'h35
`define SF_D21_2 8'h55
`define SF_D21_3 8'h75
`define SF_D21_4 8'h95
`define SF_D21_5 8'hB5
`define SF_D21_6 8'hD5
`define SF_D21_7 8'hF5
`define SF_D22_0 8'h16
`define SF_D22_1 8'h36
`define SF_D22_2 8'h56
`define SF_D22_3 8'h76
`define SF_D22_4 8'h96
`define SF_D22_5 8'hB6
`define SF_D22_6 8'hD6
`define SF_D22_7 8'hF6
`define SF_D23_0 8'h17
`define SF_D23_1 8'h37
`define SF_D23_2 8'h57
`define SF_D23_3 8'h77
`define SF_D23_4 8'h97
`define SF_D23_5 8'hB7
`define SF_D23_6 8'hD7
`define SF_D23_7 8'hF7
`define SF_D24_0 8'h18
`define SF_D24_1 8'h38
`define SF_D24_2 8'h58
`define SF_D24_3 8'h78
`define SF_D24_4 8'h98
`define SF_D24_5 8'hB8
`define SF_D24_6 8'hD8
`define SF_D24_7 8'hF8
`define SF_D25_0 8'h19
`define SF_D25_1 8'h39
`define SF_D25_2 8'h59
`define SF_D25_3 8'h79
`define SF_D25_4 8'h99
`define SF_D25_5 8'hB9
`define SF_D25_6 8'hD9
`define SF_D25_7 8'hF9
`define SF_D26_0 8'h1A
`define SF_D26_1 8'h3A
`define SF_D26_2 8'h5A
`define SF_D26_3 8'h7A
`define SF_D26_4 8'h9A
`define SF_D26_5 8'hBA
`define SF_D26_6 8'hDA
`define SF_D26_7 8'hFA
`define SF_D27_0 8'h1B
`define SF_D27_1 8'h3B
`define SF_D27_2 8'h5B
`define SF_D27_3 8'h7B
`define SF_D27_4 8'h9B
`define SF_D27_5 8'hBB
`define SF_D27_6 8'hDB
`define SF_D27_7 8'hFB
`define SF_D28_0 8'h1C
`define SF_D28_1 8'h3C
`define SF_D28_2 8'h5C
`define SF_D28_3 8'h7C
`define SF_D28_4 8'h9C
`define SF_D28_5 8'hBC
`define SF_D28_6 8'hDC
`define SF_D28_7 8'hFC
`define SF_D29_0 8'h1D
`define SF_D29_1 8'h3D
`define SF_D29_2 8'h5D
`define SF_D29_3 8'h7D
`define SF_D29_4 8'h9D
`define SF_D29_5 8'hBD
`define SF_D29_6 8'hDD
`define SF_D29_7 8'hFD
`define SF_D30_0 8'h1E
`define SF_D30_1 8'h3E
`define SF_D30_2 8'h5E
`define SF_D30_3 8'h7E
`define SF_D30_4 8'h9E
`define SF_D30_5 8'hBE
`define SF_D30_6 8'hDE
`define SF_D30_7 8'hFE
`define SF_D31_0 8'h1F
`define SF_D31_1 8'h3F
`define SF_D31_2 8'h5F
`define SF_D31_3 8'h7F
`define SF_D31_4 8'h9F
`define SF_D31_5 8'hBF
`define SF_D31_6 8'hDF
`define SF_D31_7 8'hFF

// Named 8-bit K codes
`define SF_K28_0 8'h1C
`define SF_K28_1 8'h3C
`define SF_K28_2 8'h5C
`define SF_K28_3 8'h7C
`define SF_K28_4 8'h9C
`define SF_K28_5 8'hBC
`define SF_K28_6 8'hDC
`define SF_K28_7 8'hFC
`define SF_K23_7 8'hF7
`define SF_K27_7 8'hFB
`define SF_K29_7 8'hFD
`define SF_K30_7 8'hFE
`define SF_K00_0 8'h00  // invalid K0.0, used for RXERR only

// ----------------------------------------------------------------------------
// 10-bit code groups
// ----------------------------------------------------------------------------
`define SF_8B10B_D0_0_RDN 10'b0010111001 // abcdei=100111 fghj=0100
`define SF_8B10B_D0_0_RDP 10'b1101000110 // abcdei=011000 fghj=1011
`define SF_8B10B_D0_1_RDN 10'b1001111001 // abcdei=100111 fghj=1001
`define SF_8B10B_D0_1_RDP 10'b1001000110 // abcdei=011000 fghj=1001
`define SF_8B10B_D0_2_RDN 10'b1010111001 // abcdei=100111 fghj=0101
`define SF_8B10B_D0_2_RDP 10'b1010000110 // abcdei=011000 fghj=0101
`define SF_8B10B_D0_3_RDN 10'b1100111001 // abcdei=100111 fghj=0011
`define SF_8B10B_D0_3_RDP 10'b0011000110 // abcdei=011000 fghj=1100
`define SF_8B10B_D0_4_RDN 10'b0100111001 // abcdei=100111 fghj=0010
`define SF_8B10B_D0_4_RDP 10'b1011000110 // abcdei=011000 fghj=1101
`define SF_8B10B_D0_5_RDN 10'b0101111001 // abcdei=100111 fghj=1010
`define SF_8B10B_D0_5_RDP 10'b0101000110 // abcdei=011000 fghj=1010
`define SF_8B10B_D0_6_RDN 10'b0110111001 // abcdei=100111 fghj=0110
`define SF_8B10B_D0_6_RDP 10'b0110000110 // abcdei=011000 fghj=0110
`define SF_8B10B_D0_7_RDN 10'b1000111001 // abcdei=100111 fghj=0001
`define SF_8B10B_D0_7_RDP 10'b0111000110 // abcdei=011000 fghj=1110
`define SF_8B10B_D1_0_RDN 10'b0010101110 // abcdei=011101 fghj=0100
`define SF_8B10B_D1_0_RDP 10'b1101010001 // abcdei=100010 fghj=1011
`define SF_8B10B_D1_1_RDN 10'b1001101110 // abcdei=011101 fghj=1001
`define SF_8B10B_D1_1_RDP 10'b1001010001 // abcdei=100010 fghj=1001
`define SF_8B10B_D1_2_RDN 10'b1010101110 // abcdei=011101 fghj=0101
`define SF_8B10B_D1_2_RDP 10'b1010010001 // abcdei=100010 fghj=0101
`define SF_8B10B_D1_3_RDN 10'b1100101110 // abcdei=011101 fghj=0011
`define SF_8B10B_D1_3_RDP 10'b0011010001 // abcdei=100010 fghj=1100
`define SF_8B10B_D1_4_RDN 10'b0100101110 // abcdei=011101 fghj=0010
`define SF_8B10B_D1_4_RDP 10'b1011010001 // abcdei=100010 fghj=1101
`define SF_8B10B_D1_5_RDN 10'b0101101110 // abcdei=011101 fghj=1010
`define SF_8B10B_D1_5_RDP 10'b0101010001 // abcdei=100010 fghj=1010
`define SF_8B10B_D1_6_RDN 10'b0110101110 // abcdei=011101 fghj=0110
`define SF_8B10B_D1_6_RDP 10'b0110010001 // abcdei=100010 fghj=0110
`define SF_8B10B_D1_7_RDN 10'b1000101110 // abcdei=011101 fghj=0001
`define SF_8B10B_D1_7_RDP 10'b0111010001 // abcdei=100010 fghj=1110
`define SF_8B10B_D2_0_RDN 10'b0010101101 // abcdei=101101 fghj=0100
`define SF_8B10B_D2_0_RDP 10'b1101010010 // abcdei=010010 fghj=1011
`define SF_8B10B_D2_1_RDN 10'b1001101101 // abcdei=101101 fghj=1001
`define SF_8B10B_D2_1_RDP 10'b1001010010 // abcdei=010010 fghj=1001
`define SF_8B10B_D2_2_RDN 10'b1010101101 // abcdei=101101 fghj=0101
`define SF_8B10B_D2_2_RDP 10'b1010010010 // abcdei=010010 fghj=0101
`define SF_8B10B_D2_3_RDN 10'b1100101101 // abcdei=101101 fghj=0011
`define SF_8B10B_D2_3_RDP 10'b0011010010 // abcdei=010010 fghj=1100
`define SF_8B10B_D2_4_RDN 10'b0100101101 // abcdei=101101 fghj=0010
`define SF_8B10B_D2_4_RDP 10'b1011010010 // abcdei=010010 fghj=1101
`define SF_8B10B_D2_5_RDN 10'b0101101101 // abcdei=101101 fghj=1010
`define SF_8B10B_D2_5_RDP 10'b0101010010 // abcdei=010010 fghj=1010
`define SF_8B10B_D2_6_RDN 10'b0110101101 // abcdei=101101 fghj=0110
`define SF_8B10B_D2_6_RDP 10'b0110010010 // abcdei=010010 fghj=0110
`define SF_8B10B_D2_7_RDN 10'b1000101101 // abcdei=101101 fghj=0001
`define SF_8B10B_D2_7_RDP 10'b0111010010 // abcdei=010010 fghj=1110
`define SF_8B10B_D3_0_RDN 10'b1101100011 // abcdei=110001 fghj=1011
`define SF_8B10B_D3_0_RDP 10'b0010100011 // abcdei=110001 fghj=0100
`define SF_8B10B_D3_1_RDN 10'b1001100011 // abcdei=110001 fghj=1001 neutral
`define SF_8B10B_D3_1_RDP 10'b1001100011 // abcdei=110001 fghj=1001 neutral
`define SF_8B10B_D3_2_RDN 10'b1010100011 // abcdei=110001 fghj=0101 neutral
`define SF_8B10B_D3_2_RDP 10'b1010100011 // abcdei=110001 fghj=0101 neutral
`define SF_8B10B_D3_3_RDN 10'b0011100011 // abcdei=110001 fghj=1100
`define SF_8B10B_D3_3_RDP 10'b1100100011 // abcdei=110001 fghj=0011
`define SF_8B10B_D3_4_RDN 10'b1011100011 // abcdei=110001 fghj=1101
`define SF_8B10B_D3_4_RDP 10'b0100100011 // abcdei=110001 fghj=0010
`define SF_8B10B_D3_5_RDN 10'b0101100011 // abcdei=110001 fghj=1010 neutral
`define SF_8B10B_D3_5_RDP 10'b0101100011 // abcdei=110001 fghj=1010 neutral
`define SF_8B10B_D3_6_RDN 10'b0110100011 // abcdei=110001 fghj=0110 neutral
`define SF_8B10B_D3_6_RDP 10'b0110100011 // abcdei=110001 fghj=0110 neutral
`define SF_8B10B_D3_7_RDN 10'b0111100011 // abcdei=110001 fghj=1110
`define SF_8B10B_D3_7_RDP 10'b1000100011 // abcdei=110001 fghj=0001
`define SF_8B10B_D4_0_RDN 10'b0010101011 // abcdei=110101 fghj=0100
`define SF_8B10B_D4_0_RDP 10'b1101010100 // abcdei=001010 fghj=1011
`define SF_8B10B_D4_1_RDN 10'b1001101011 // abcdei=110101 fghj=1001
`define SF_8B10B_D4_1_RDP 10'b1001010100 // abcdei=001010 fghj=1001
`define SF_8B10B_D4_2_RDN 10'b1010101011 // abcdei=110101 fghj=0101
`define SF_8B10B_D4_2_RDP 10'b1010010100 // abcdei=001010 fghj=0101
`define SF_8B10B_D4_3_RDN 10'b1100101011 // abcdei=110101 fghj=0011
`define SF_8B10B_D4_3_RDP 10'b0011010100 // abcdei=001010 fghj=1100
`define SF_8B10B_D4_4_RDN 10'b0100101011 // abcdei=110101 fghj=0010
`define SF_8B10B_D4_4_RDP 10'b1011010100 // abcdei=001010 fghj=1101
`define SF_8B10B_D4_5_RDN 10'b0101101011 // abcdei=110101 fghj=1010
`define SF_8B10B_D4_5_RDP 10'b0101010100 // abcdei=001010 fghj=1010
`define SF_8B10B_D4_6_RDN 10'b0110101011 // abcdei=110101 fghj=0110
`define SF_8B10B_D4_6_RDP 10'b0110010100 // abcdei=001010 fghj=0110
`define SF_8B10B_D4_7_RDN 10'b1000101011 // abcdei=110101 fghj=0001
`define SF_8B10B_D4_7_RDP 10'b0111010100 // abcdei=001010 fghj=1110
`define SF_8B10B_D5_0_RDN 10'b1101100101 // abcdei=101001 fghj=1011
`define SF_8B10B_D5_0_RDP 10'b0010100101 // abcdei=101001 fghj=0100
`define SF_8B10B_D5_1_RDN 10'b1001100101 // abcdei=101001 fghj=1001 neutral
`define SF_8B10B_D5_1_RDP 10'b1001100101 // abcdei=101001 fghj=1001 neutral
`define SF_8B10B_D5_2_RDN 10'b1010100101 // abcdei=101001 fghj=0101 neutral
`define SF_8B10B_D5_2_RDP 10'b1010100101 // abcdei=101001 fghj=0101 neutral
`define SF_8B10B_D5_3_RDN 10'b0011100101 // abcdei=101001 fghj=1100
`define SF_8B10B_D5_3_RDP 10'b1100100101 // abcdei=101001 fghj=0011
`define SF_8B10B_D5_4_RDN 10'b1011100101 // abcdei=101001 fghj=1101
`define SF_8B10B_D5_4_RDP 10'b0100100101 // abcdei=101001 fghj=0010
`define SF_8B10B_D5_5_RDN 10'b0101100101 // abcdei=101001 fghj=1010 neutral
`define SF_8B10B_D5_5_RDP 10'b0101100101 // abcdei=101001 fghj=1010 neutral
`define SF_8B10B_D5_6_RDN 10'b0110100101 // abcdei=101001 fghj=0110 neutral
`define SF_8B10B_D5_6_RDP 10'b0110100101 // abcdei=101001 fghj=0110 neutral
`define SF_8B10B_D5_7_RDN 10'b0111100101 // abcdei=101001 fghj=1110
`define SF_8B10B_D5_7_RDP 10'b1000100101 // abcdei=101001 fghj=0001
`define SF_8B10B_D6_0_RDN 10'b1101100110 // abcdei=011001 fghj=1011
`define SF_8B10B_D6_0_RDP 10'b0010100110 // abcdei=011001 fghj=0100
`define SF_8B10B_D6_1_RDN 10'b1001100110 // abcdei=011001 fghj=1001 neutral
`define SF_8B10B_D6_1_RDP 10'b1001100110 // abcdei=011001 fghj=1001 neutral
`define SF_8B10B_D6_2_RDN 10'b1010100110 // abcdei=011001 fghj=0101 neutral
`define SF_8B10B_D6_2_RDP 10'b1010100110 // abcdei=011001 fghj=0101 neutral
`define SF_8B10B_D6_3_RDN 10'b0011100110 // abcdei=011001 fghj=1100
`define SF_8B10B_D6_3_RDP 10'b1100100110 // abcdei=011001 fghj=0011
`define SF_8B10B_D6_4_RDN 10'b1011100110 // abcdei=011001 fghj=1101
`define SF_8B10B_D6_4_RDP 10'b0100100110 // abcdei=011001 fghj=0010
`define SF_8B10B_D6_5_RDN 10'b0101100110 // abcdei=011001 fghj=1010 neutral
`define SF_8B10B_D6_5_RDP 10'b0101100110 // abcdei=011001 fghj=1010 neutral
`define SF_8B10B_D6_6_RDN 10'b0110100110 // abcdei=011001 fghj=0110 neutral
`define SF_8B10B_D6_6_RDP 10'b0110100110 // abcdei=011001 fghj=0110 neutral
`define SF_8B10B_D6_7_RDN 10'b0111100110 // abcdei=011001 fghj=1110
`define SF_8B10B_D6_7_RDP 10'b1000100110 // abcdei=011001 fghj=0001
`define SF_8B10B_D7_0_RDN 10'b1101000111 // abcdei=111000 fghj=1011
`define SF_8B10B_D7_0_RDP 10'b0010111000 // abcdei=000111 fghj=0100
`define SF_8B10B_D7_1_RDN 10'b1001000111 // abcdei=111000 fghj=1001
`define SF_8B10B_D7_1_RDP 10'b1001111000 // abcdei=000111 fghj=1001
`define SF_8B10B_D7_2_RDN 10'b1010000111 // abcdei=111000 fghj=0101
`define SF_8B10B_D7_2_RDP 10'b1010111000 // abcdei=000111 fghj=0101
`define SF_8B10B_D7_3_RDN 10'b0011000111 // abcdei=111000 fghj=1100
`define SF_8B10B_D7_3_RDP 10'b1100111000 // abcdei=000111 fghj=0011
`define SF_8B10B_D7_4_RDN 10'b1011000111 // abcdei=111000 fghj=1101
`define SF_8B10B_D7_4_RDP 10'b0100111000 // abcdei=000111 fghj=0010
`define SF_8B10B_D7_5_RDN 10'b0101000111 // abcdei=111000 fghj=1010
`define SF_8B10B_D7_5_RDP 10'b0101111000 // abcdei=000111 fghj=1010
`define SF_8B10B_D7_6_RDN 10'b0110000111 // abcdei=111000 fghj=0110
`define SF_8B10B_D7_6_RDP 10'b0110111000 // abcdei=000111 fghj=0110
`define SF_8B10B_D7_7_RDN 10'b0111000111 // abcdei=111000 fghj=1110
`define SF_8B10B_D7_7_RDP 10'b1000111000 // abcdei=000111 fghj=0001
`define SF_8B10B_D8_0_RDN 10'b0010100111 // abcdei=111001 fghj=0100
`define SF_8B10B_D8_0_RDP 10'b1101011000 // abcdei=000110 fghj=1011
`define SF_8B10B_D8_1_RDN 10'b1001100111 // abcdei=111001 fghj=1001
`define SF_8B10B_D8_1_RDP 10'b1001011000 // abcdei=000110 fghj=1001
`define SF_8B10B_D8_2_RDN 10'b1010100111 // abcdei=111001 fghj=0101
`define SF_8B10B_D8_2_RDP 10'b1010011000 // abcdei=000110 fghj=0101
`define SF_8B10B_D8_3_RDN 10'b1100100111 // abcdei=111001 fghj=0011
`define SF_8B10B_D8_3_RDP 10'b0011011000 // abcdei=000110 fghj=1100
`define SF_8B10B_D8_4_RDN 10'b0100100111 // abcdei=111001 fghj=0010
`define SF_8B10B_D8_4_RDP 10'b1011011000 // abcdei=000110 fghj=1101
`define SF_8B10B_D8_5_RDN 10'b0101100111 // abcdei=111001 fghj=1010
`define SF_8B10B_D8_5_RDP 10'b0101011000 // abcdei=000110 fghj=1010
`define SF_8B10B_D8_6_RDN 10'b0110100111 // abcdei=111001 fghj=0110
`define SF_8B10B_D8_6_RDP 10'b0110011000 // abcdei=000110 fghj=0110
`define SF_8B10B_D8_7_RDN 10'b1000100111 // abcdei=111001 fghj=0001
`define SF_8B10B_D8_7_RDP 10'b0111011000 // abcdei=000110 fghj=1110
`define SF_8B10B_D9_0_RDN 10'b1101101001 // abcdei=100101 fghj=1011
`define SF_8B10B_D9_0_RDP 10'b0010101001 // abcdei=100101 fghj=0100
`define SF_8B10B_D9_1_RDN 10'b1001101001 // abcdei=100101 fghj=1001 neutral
`define SF_8B10B_D9_1_RDP 10'b1001101001 // abcdei=100101 fghj=1001 neutral
`define SF_8B10B_D9_2_RDN 10'b1010101001 // abcdei=100101 fghj=0101 neutral
`define SF_8B10B_D9_2_RDP 10'b1010101001 // abcdei=100101 fghj=0101 neutral
`define SF_8B10B_D9_3_RDN 10'b0011101001 // abcdei=100101 fghj=1100
`define SF_8B10B_D9_3_RDP 10'b1100101001 // abcdei=100101 fghj=0011
`define SF_8B10B_D9_4_RDN 10'b1011101001 // abcdei=100101 fghj=1101
`define SF_8B10B_D9_4_RDP 10'b0100101001 // abcdei=100101 fghj=0010
`define SF_8B10B_D9_5_RDN 10'b0101101001 // abcdei=100101 fghj=1010 neutral
`define SF_8B10B_D9_5_RDP 10'b0101101001 // abcdei=100101 fghj=1010 neutral
`define SF_8B10B_D9_6_RDN 10'b0110101001 // abcdei=100101 fghj=0110 neutral
`define SF_8B10B_D9_6_RDP 10'b0110101001 // abcdei=100101 fghj=0110 neutral
`define SF_8B10B_D9_7_RDN 10'b0111101001 // abcdei=100101 fghj=1110
`define SF_8B10B_D9_7_RDP 10'b1000101001 // abcdei=100101 fghj=0001
`define SF_8B10B_D10_0_RDN 10'b1101101010 // abcdei=010101 fghj=1011
`define SF_8B10B_D10_0_RDP 10'b0010101010 // abcdei=010101 fghj=0100
`define SF_8B10B_D10_1_RDN 10'b1001101010 // abcdei=010101 fghj=1001 neutral
`define SF_8B10B_D10_1_RDP 10'b1001101010 // abcdei=010101 fghj=1001 neutral
`define SF_8B10B_D10_2_RDN 10'b1010101010 // abcdei=010101 fghj=0101 neutral
`define SF_8B10B_D10_2_RDP 10'b1010101010 // abcdei=010101 fghj=0101 neutral
`define SF_8B10B_D10_3_RDN 10'b0011101010 // abcdei=010101 fghj=1100
`define SF_8B10B_D10_3_RDP 10'b1100101010 // abcdei=010101 fghj=0011
`define SF_8B10B_D10_4_RDN 10'b1011101010 // abcdei=010101 fghj=1101
`define SF_8B10B_D10_4_RDP 10'b0100101010 // abcdei=010101 fghj=0010
`define SF_8B10B_D10_5_RDN 10'b0101101010 // abcdei=010101 fghj=1010 neutral
`define SF_8B10B_D10_5_RDP 10'b0101101010 // abcdei=010101 fghj=1010 neutral
`define SF_8B10B_D10_6_RDN 10'b0110101010 // abcdei=010101 fghj=0110 neutral
`define SF_8B10B_D10_6_RDP 10'b0110101010 // abcdei=010101 fghj=0110 neutral
`define SF_8B10B_D10_7_RDN 10'b0111101010 // abcdei=010101 fghj=1110
`define SF_8B10B_D10_7_RDP 10'b1000101010 // abcdei=010101 fghj=0001
`define SF_8B10B_D11_0_RDN 10'b1101001011 // abcdei=110100 fghj=1011
`define SF_8B10B_D11_0_RDP 10'b0010001011 // abcdei=110100 fghj=0100
`define SF_8B10B_D11_1_RDN 10'b1001001011 // abcdei=110100 fghj=1001 neutral
`define SF_8B10B_D11_1_RDP 10'b1001001011 // abcdei=110100 fghj=1001 neutral
`define SF_8B10B_D11_2_RDN 10'b1010001011 // abcdei=110100 fghj=0101 neutral
`define SF_8B10B_D11_2_RDP 10'b1010001011 // abcdei=110100 fghj=0101 neutral
`define SF_8B10B_D11_3_RDN 10'b0011001011 // abcdei=110100 fghj=1100
`define SF_8B10B_D11_3_RDP 10'b1100001011 // abcdei=110100 fghj=0011
`define SF_8B10B_D11_4_RDN 10'b1011001011 // abcdei=110100 fghj=1101
`define SF_8B10B_D11_4_RDP 10'b0100001011 // abcdei=110100 fghj=0010
`define SF_8B10B_D11_5_RDN 10'b0101001011 // abcdei=110100 fghj=1010 neutral
`define SF_8B10B_D11_5_RDP 10'b0101001011 // abcdei=110100 fghj=1010 neutral
`define SF_8B10B_D11_6_RDN 10'b0110001011 // abcdei=110100 fghj=0110 neutral
`define SF_8B10B_D11_6_RDP 10'b0110001011 // abcdei=110100 fghj=0110 neutral
`define SF_8B10B_D11_7_RDN 10'b0111001011 // abcdei=110100 fghj=1110
`define SF_8B10B_D11_7_RDP 10'b1000001011 // abcdei=110100 fghj=0001
`define SF_8B10B_D12_0_RDN 10'b1101101100 // abcdei=001101 fghj=1011
`define SF_8B10B_D12_0_RDP 10'b0010101100 // abcdei=001101 fghj=0100
`define SF_8B10B_D12_1_RDN 10'b1001101100 // abcdei=001101 fghj=1001 neutral
`define SF_8B10B_D12_1_RDP 10'b1001101100 // abcdei=001101 fghj=1001 neutral
`define SF_8B10B_D12_2_RDN 10'b1010101100 // abcdei=001101 fghj=0101 neutral
`define SF_8B10B_D12_2_RDP 10'b1010101100 // abcdei=001101 fghj=0101 neutral
`define SF_8B10B_D12_3_RDN 10'b0011101100 // abcdei=001101 fghj=1100
`define SF_8B10B_D12_3_RDP 10'b1100101100 // abcdei=001101 fghj=0011
`define SF_8B10B_D12_4_RDN 10'b1011101100 // abcdei=001101 fghj=1101
`define SF_8B10B_D12_4_RDP 10'b0100101100 // abcdei=001101 fghj=0010
`define SF_8B10B_D12_5_RDN 10'b0101101100 // abcdei=001101 fghj=1010 neutral
`define SF_8B10B_D12_5_RDP 10'b0101101100 // abcdei=001101 fghj=1010 neutral
`define SF_8B10B_D12_6_RDN 10'b0110101100 // abcdei=001101 fghj=0110 neutral
`define SF_8B10B_D12_6_RDP 10'b0110101100 // abcdei=001101 fghj=0110 neutral
`define SF_8B10B_D12_7_RDN 10'b0111101100 // abcdei=001101 fghj=1110
`define SF_8B10B_D12_7_RDP 10'b1000101100 // abcdei=001101 fghj=0001
`define SF_8B10B_D13_0_RDN 10'b1101001101 // abcdei=101100 fghj=1011
`define SF_8B10B_D13_0_RDP 10'b0010001101 // abcdei=101100 fghj=0100
`define SF_8B10B_D13_1_RDN 10'b1001001101 // abcdei=101100 fghj=1001 neutral
`define SF_8B10B_D13_1_RDP 10'b1001001101 // abcdei=101100 fghj=1001 neutral
`define SF_8B10B_D13_2_RDN 10'b1010001101 // abcdei=101100 fghj=0101 neutral
`define SF_8B10B_D13_2_RDP 10'b1010001101 // abcdei=101100 fghj=0101 neutral
`define SF_8B10B_D13_3_RDN 10'b0011001101 // abcdei=101100 fghj=1100
`define SF_8B10B_D13_3_RDP 10'b1100001101 // abcdei=101100 fghj=0011
`define SF_8B10B_D13_4_RDN 10'b1011001101 // abcdei=101100 fghj=1101
`define SF_8B10B_D13_4_RDP 10'b0100001101 // abcdei=101100 fghj=0010
`define SF_8B10B_D13_5_RDN 10'b0101001101 // abcdei=101100 fghj=1010 neutral
`define SF_8B10B_D13_5_RDP 10'b0101001101 // abcdei=101100 fghj=1010 neutral
`define SF_8B10B_D13_6_RDN 10'b0110001101 // abcdei=101100 fghj=0110 neutral
`define SF_8B10B_D13_6_RDP 10'b0110001101 // abcdei=101100 fghj=0110 neutral
`define SF_8B10B_D13_7_RDN 10'b0111001101 // abcdei=101100 fghj=1110
`define SF_8B10B_D13_7_RDP 10'b1000001101 // abcdei=101100 fghj=0001
`define SF_8B10B_D14_0_RDN 10'b1101001110 // abcdei=011100 fghj=1011
`define SF_8B10B_D14_0_RDP 10'b0010001110 // abcdei=011100 fghj=0100
`define SF_8B10B_D14_1_RDN 10'b1001001110 // abcdei=011100 fghj=1001 neutral
`define SF_8B10B_D14_1_RDP 10'b1001001110 // abcdei=011100 fghj=1001 neutral
`define SF_8B10B_D14_2_RDN 10'b1010001110 // abcdei=011100 fghj=0101 neutral
`define SF_8B10B_D14_2_RDP 10'b1010001110 // abcdei=011100 fghj=0101 neutral
`define SF_8B10B_D14_3_RDN 10'b0011001110 // abcdei=011100 fghj=1100
`define SF_8B10B_D14_3_RDP 10'b1100001110 // abcdei=011100 fghj=0011
`define SF_8B10B_D14_4_RDN 10'b1011001110 // abcdei=011100 fghj=1101
`define SF_8B10B_D14_4_RDP 10'b0100001110 // abcdei=011100 fghj=0010
`define SF_8B10B_D14_5_RDN 10'b0101001110 // abcdei=011100 fghj=1010 neutral
`define SF_8B10B_D14_5_RDP 10'b0101001110 // abcdei=011100 fghj=1010 neutral
`define SF_8B10B_D14_6_RDN 10'b0110001110 // abcdei=011100 fghj=0110 neutral
`define SF_8B10B_D14_6_RDP 10'b0110001110 // abcdei=011100 fghj=0110 neutral
`define SF_8B10B_D14_7_RDN 10'b0111001110 // abcdei=011100 fghj=1110
`define SF_8B10B_D14_7_RDP 10'b1000001110 // abcdei=011100 fghj=0001
`define SF_8B10B_D15_0_RDN 10'b0010111010 // abcdei=010111 fghj=0100
`define SF_8B10B_D15_0_RDP 10'b1101000101 // abcdei=101000 fghj=1011
`define SF_8B10B_D15_1_RDN 10'b1001111010 // abcdei=010111 fghj=1001
`define SF_8B10B_D15_1_RDP 10'b1001000101 // abcdei=101000 fghj=1001
`define SF_8B10B_D15_2_RDN 10'b1010111010 // abcdei=010111 fghj=0101
`define SF_8B10B_D15_2_RDP 10'b1010000101 // abcdei=101000 fghj=0101
`define SF_8B10B_D15_3_RDN 10'b1100111010 // abcdei=010111 fghj=0011
`define SF_8B10B_D15_3_RDP 10'b0011000101 // abcdei=101000 fghj=1100
`define SF_8B10B_D15_4_RDN 10'b0100111010 // abcdei=010111 fghj=0010
`define SF_8B10B_D15_4_RDP 10'b1011000101 // abcdei=101000 fghj=1101
`define SF_8B10B_D15_5_RDN 10'b0101111010 // abcdei=010111 fghj=1010
`define SF_8B10B_D15_5_RDP 10'b0101000101 // abcdei=101000 fghj=1010
`define SF_8B10B_D15_6_RDN 10'b0110111010 // abcdei=010111 fghj=0110
`define SF_8B10B_D15_6_RDP 10'b0110000101 // abcdei=101000 fghj=0110
`define SF_8B10B_D15_7_RDN 10'b1000111010 // abcdei=010111 fghj=0001
`define SF_8B10B_D15_7_RDP 10'b0111000101 // abcdei=101000 fghj=1110
`define SF_8B10B_D16_0_RDN 10'b0010110110 // abcdei=011011 fghj=0100
`define SF_8B10B_D16_0_RDP 10'b1101001001 // abcdei=100100 fghj=1011
`define SF_8B10B_D16_1_RDN 10'b1001110110 // abcdei=011011 fghj=1001
`define SF_8B10B_D16_1_RDP 10'b1001001001 // abcdei=100100 fghj=1001
`define SF_8B10B_D16_2_RDN 10'b1010110110 // abcdei=011011 fghj=0101
`define SF_8B10B_D16_2_RDP 10'b1010001001 // abcdei=100100 fghj=0101
`define SF_8B10B_D16_3_RDN 10'b1100110110 // abcdei=011011 fghj=0011
`define SF_8B10B_D16_3_RDP 10'b0011001001 // abcdei=100100 fghj=1100
`define SF_8B10B_D16_4_RDN 10'b0100110110 // abcdei=011011 fghj=0010
`define SF_8B10B_D16_4_RDP 10'b1011001001 // abcdei=100100 fghj=1101
`define SF_8B10B_D16_5_RDN 10'b0101110110 // abcdei=011011 fghj=1010
`define SF_8B10B_D16_5_RDP 10'b0101001001 // abcdei=100100 fghj=1010
`define SF_8B10B_D16_6_RDN 10'b0110110110 // abcdei=011011 fghj=0110
`define SF_8B10B_D16_6_RDP 10'b0110001001 // abcdei=100100 fghj=0110
`define SF_8B10B_D16_7_RDN 10'b1000110110 // abcdei=011011 fghj=0001
`define SF_8B10B_D16_7_RDP 10'b0111001001 // abcdei=100100 fghj=1110
`define SF_8B10B_D17_0_RDN 10'b1101110001 // abcdei=100011 fghj=1011
`define SF_8B10B_D17_0_RDP 10'b0010110001 // abcdei=100011 fghj=0100
`define SF_8B10B_D17_1_RDN 10'b1001110001 // abcdei=100011 fghj=1001 neutral
`define SF_8B10B_D17_1_RDP 10'b1001110001 // abcdei=100011 fghj=1001 neutral
`define SF_8B10B_D17_2_RDN 10'b1010110001 // abcdei=100011 fghj=0101 neutral
`define SF_8B10B_D17_2_RDP 10'b1010110001 // abcdei=100011 fghj=0101 neutral
`define SF_8B10B_D17_3_RDN 10'b0011110001 // abcdei=100011 fghj=1100
`define SF_8B10B_D17_3_RDP 10'b1100110001 // abcdei=100011 fghj=0011
`define SF_8B10B_D17_4_RDN 10'b1011110001 // abcdei=100011 fghj=1101
`define SF_8B10B_D17_4_RDP 10'b0100110001 // abcdei=100011 fghj=0010
`define SF_8B10B_D17_5_RDN 10'b0101110001 // abcdei=100011 fghj=1010 neutral
`define SF_8B10B_D17_5_RDP 10'b0101110001 // abcdei=100011 fghj=1010 neutral
`define SF_8B10B_D17_6_RDN 10'b0110110001 // abcdei=100011 fghj=0110 neutral
`define SF_8B10B_D17_6_RDP 10'b0110110001 // abcdei=100011 fghj=0110 neutral
`define SF_8B10B_D17_7_RDN 10'b1110110001 // abcdei=100011 fghj=0111
`define SF_8B10B_D17_7_RDP 10'b0001110001 // abcdei=100011 fghj=1000
`define SF_8B10B_D17_7_RDN_ALT 10'b0111110001 // abcdei=100011 fghj=1110 primary
`define SF_8B10B_D17_7_RDP_ALT 10'b1000110001 // abcdei=100011 fghj=0001 primary
`define SF_8B10B_D18_0_RDN 10'b1101110010 // abcdei=010011 fghj=1011
`define SF_8B10B_D18_0_RDP 10'b0010110010 // abcdei=010011 fghj=0100
`define SF_8B10B_D18_1_RDN 10'b1001110010 // abcdei=010011 fghj=1001 neutral
`define SF_8B10B_D18_1_RDP 10'b1001110010 // abcdei=010011 fghj=1001 neutral
`define SF_8B10B_D18_2_RDN 10'b1010110010 // abcdei=010011 fghj=0101 neutral
`define SF_8B10B_D18_2_RDP 10'b1010110010 // abcdei=010011 fghj=0101 neutral
`define SF_8B10B_D18_3_RDN 10'b0011110010 // abcdei=010011 fghj=1100
`define SF_8B10B_D18_3_RDP 10'b1100110010 // abcdei=010011 fghj=0011
`define SF_8B10B_D18_4_RDN 10'b1011110010 // abcdei=010011 fghj=1101
`define SF_8B10B_D18_4_RDP 10'b0100110010 // abcdei=010011 fghj=0010
`define SF_8B10B_D18_5_RDN 10'b0101110010 // abcdei=010011 fghj=1010 neutral
`define SF_8B10B_D18_5_RDP 10'b0101110010 // abcdei=010011 fghj=1010 neutral
`define SF_8B10B_D18_6_RDN 10'b0110110010 // abcdei=010011 fghj=0110 neutral
`define SF_8B10B_D18_6_RDP 10'b0110110010 // abcdei=010011 fghj=0110 neutral
`define SF_8B10B_D18_7_RDN 10'b1110110010 // abcdei=010011 fghj=0111
`define SF_8B10B_D18_7_RDP 10'b0001110010 // abcdei=010011 fghj=1000
`define SF_8B10B_D18_7_RDN_ALT 10'b0111110010 // abcdei=010011 fghj=1110 primary
`define SF_8B10B_D18_7_RDP_ALT 10'b1000110010 // abcdei=010011 fghj=0001 primary
`define SF_8B10B_D19_0_RDN 10'b1101010011 // abcdei=110010 fghj=1011
`define SF_8B10B_D19_0_RDP 10'b0010010011 // abcdei=110010 fghj=0100
`define SF_8B10B_D19_1_RDN 10'b1001010011 // abcdei=110010 fghj=1001 neutral
`define SF_8B10B_D19_1_RDP 10'b1001010011 // abcdei=110010 fghj=1001 neutral
`define SF_8B10B_D19_2_RDN 10'b1010010011 // abcdei=110010 fghj=0101 neutral
`define SF_8B10B_D19_2_RDP 10'b1010010011 // abcdei=110010 fghj=0101 neutral
`define SF_8B10B_D19_3_RDN 10'b0011010011 // abcdei=110010 fghj=1100
`define SF_8B10B_D19_3_RDP 10'b1100010011 // abcdei=110010 fghj=0011
`define SF_8B10B_D19_4_RDN 10'b1011010011 // abcdei=110010 fghj=1101
`define SF_8B10B_D19_4_RDP 10'b0100010011 // abcdei=110010 fghj=0010
`define SF_8B10B_D19_5_RDN 10'b0101010011 // abcdei=110010 fghj=1010 neutral
`define SF_8B10B_D19_5_RDP 10'b0101010011 // abcdei=110010 fghj=1010 neutral
`define SF_8B10B_D19_6_RDN 10'b0110010011 // abcdei=110010 fghj=0110 neutral
`define SF_8B10B_D19_6_RDP 10'b0110010011 // abcdei=110010 fghj=0110 neutral
`define SF_8B10B_D19_7_RDN 10'b0111010011 // abcdei=110010 fghj=1110
`define SF_8B10B_D19_7_RDP 10'b1000010011 // abcdei=110010 fghj=0001
`define SF_8B10B_D20_0_RDN 10'b1101110100 // abcdei=001011 fghj=1011
`define SF_8B10B_D20_0_RDP 10'b0010110100 // abcdei=001011 fghj=0100
`define SF_8B10B_D20_1_RDN 10'b1001110100 // abcdei=001011 fghj=1001 neutral
`define SF_8B10B_D20_1_RDP 10'b1001110100 // abcdei=001011 fghj=1001 neutral
`define SF_8B10B_D20_2_RDN 10'b1010110100 // abcdei=001011 fghj=0101 neutral
`define SF_8B10B_D20_2_RDP 10'b1010110100 // abcdei=001011 fghj=0101 neutral
`define SF_8B10B_D20_3_RDN 10'b0011110100 // abcdei=001011 fghj=1100
`define SF_8B10B_D20_3_RDP 10'b1100110100 // abcdei=001011 fghj=0011
`define SF_8B10B_D20_4_RDN 10'b1011110100 // abcdei=001011 fghj=1101
`define SF_8B10B_D20_4_RDP 10'b0100110100 // abcdei=001011 fghj=0010
`define SF_8B10B_D20_5_RDN 10'b0101110100 // abcdei=001011 fghj=1010 neutral
`define SF_8B10B_D20_5_RDP 10'b0101110100 // abcdei=001011 fghj=1010 neutral
`define SF_8B10B_D20_6_RDN 10'b0110110100 // abcdei=001011 fghj=0110 neutral
`define SF_8B10B_D20_6_RDP 10'b0110110100 // abcdei=001011 fghj=0110 neutral
`define SF_8B10B_D20_7_RDN 10'b1110110100 // abcdei=001011 fghj=0111
`define SF_8B10B_D20_7_RDP 10'b0001110100 // abcdei=001011 fghj=1000
`define SF_8B10B_D20_7_RDN_ALT 10'b0111110100 // abcdei=001011 fghj=1110 primary
`define SF_8B10B_D20_7_RDP_ALT 10'b1000110100 // abcdei=001011 fghj=0001 primary
`define SF_8B10B_D21_0_RDN 10'b1101010101 // abcdei=101010 fghj=1011
`define SF_8B10B_D21_0_RDP 10'b0010010101 // abcdei=101010 fghj=0100
`define SF_8B10B_D21_1_RDN 10'b1001010101 // abcdei=101010 fghj=1001 neutral
`define SF_8B10B_D21_1_RDP 10'b1001010101 // abcdei=101010 fghj=1001 neutral
`define SF_8B10B_D21_2_RDN 10'b1010010101 // abcdei=101010 fghj=0101 neutral
`define SF_8B10B_D21_2_RDP 10'b1010010101 // abcdei=101010 fghj=0101 neutral
`define SF_8B10B_D21_3_RDN 10'b0011010101 // abcdei=101010 fghj=1100
`define SF_8B10B_D21_3_RDP 10'b1100010101 // abcdei=101010 fghj=0011
`define SF_8B10B_D21_4_RDN 10'b1011010101 // abcdei=101010 fghj=1101
`define SF_8B10B_D21_4_RDP 10'b0100010101 // abcdei=101010 fghj=0010
`define SF_8B10B_D21_5_RDN 10'b0101010101 // abcdei=101010 fghj=1010 neutral
`define SF_8B10B_D21_5_RDP 10'b0101010101 // abcdei=101010 fghj=1010 neutral
`define SF_8B10B_D21_6_RDN 10'b0110010101 // abcdei=101010 fghj=0110 neutral
`define SF_8B10B_D21_6_RDP 10'b0110010101 // abcdei=101010 fghj=0110 neutral
`define SF_8B10B_D21_7_RDN 10'b0111010101 // abcdei=101010 fghj=1110
`define SF_8B10B_D21_7_RDP 10'b1000010101 // abcdei=101010 fghj=0001
`define SF_8B10B_D22_0_RDN 10'b1101010110 // abcdei=011010 fghj=1011
`define SF_8B10B_D22_0_RDP 10'b0010010110 // abcdei=011010 fghj=0100
`define SF_8B10B_D22_1_RDN 10'b1001010110 // abcdei=011010 fghj=1001 neutral
`define SF_8B10B_D22_1_RDP 10'b1001010110 // abcdei=011010 fghj=1001 neutral
`define SF_8B10B_D22_2_RDN 10'b1010010110 // abcdei=011010 fghj=0101 neutral
`define SF_8B10B_D22_2_RDP 10'b1010010110 // abcdei=011010 fghj=0101 neutral
`define SF_8B10B_D22_3_RDN 10'b0011010110 // abcdei=011010 fghj=1100
`define SF_8B10B_D22_3_RDP 10'b1100010110 // abcdei=011010 fghj=0011
`define SF_8B10B_D22_4_RDN 10'b1011010110 // abcdei=011010 fghj=1101
`define SF_8B10B_D22_4_RDP 10'b0100010110 // abcdei=011010 fghj=0010
`define SF_8B10B_D22_5_RDN 10'b0101010110 // abcdei=011010 fghj=1010 neutral
`define SF_8B10B_D22_5_RDP 10'b0101010110 // abcdei=011010 fghj=1010 neutral
`define SF_8B10B_D22_6_RDN 10'b0110010110 // abcdei=011010 fghj=0110 neutral
`define SF_8B10B_D22_6_RDP 10'b0110010110 // abcdei=011010 fghj=0110 neutral
`define SF_8B10B_D22_7_RDN 10'b0111010110 // abcdei=011010 fghj=1110
`define SF_8B10B_D22_7_RDP 10'b1000010110 // abcdei=011010 fghj=0001
`define SF_8B10B_D23_0_RDN 10'b0010010111 // abcdei=111010 fghj=0100
`define SF_8B10B_D23_0_RDP 10'b1101101000 // abcdei=000101 fghj=1011
`define SF_8B10B_D23_1_RDN 10'b1001010111 // abcdei=111010 fghj=1001
`define SF_8B10B_D23_1_RDP 10'b1001101000 // abcdei=000101 fghj=1001
`define SF_8B10B_D23_2_RDN 10'b1010010111 // abcdei=111010 fghj=0101
`define SF_8B10B_D23_2_RDP 10'b1010101000 // abcdei=000101 fghj=0101
`define SF_8B10B_D23_3_RDN 10'b1100010111 // abcdei=111010 fghj=0011
`define SF_8B10B_D23_3_RDP 10'b0011101000 // abcdei=000101 fghj=1100
`define SF_8B10B_D23_4_RDN 10'b0100010111 // abcdei=111010 fghj=0010
`define SF_8B10B_D23_4_RDP 10'b1011101000 // abcdei=000101 fghj=1101
`define SF_8B10B_D23_5_RDN 10'b0101010111 // abcdei=111010 fghj=1010
`define SF_8B10B_D23_5_RDP 10'b0101101000 // abcdei=000101 fghj=1010
`define SF_8B10B_D23_6_RDN 10'b0110010111 // abcdei=111010 fghj=0110
`define SF_8B10B_D23_6_RDP 10'b0110101000 // abcdei=000101 fghj=0110
`define SF_8B10B_D23_7_RDN 10'b1000010111 // abcdei=111010 fghj=0001
`define SF_8B10B_D23_7_RDP 10'b0111101000 // abcdei=000101 fghj=1110
`define SF_8B10B_D24_0_RDN 10'b0010110011 // abcdei=110011 fghj=0100
`define SF_8B10B_D24_0_RDP 10'b1101001100 // abcdei=001100 fghj=1011
`define SF_8B10B_D24_1_RDN 10'b1001110011 // abcdei=110011 fghj=1001
`define SF_8B10B_D24_1_RDP 10'b1001001100 // abcdei=001100 fghj=1001
`define SF_8B10B_D24_2_RDN 10'b1010110011 // abcdei=110011 fghj=0101
`define SF_8B10B_D24_2_RDP 10'b1010001100 // abcdei=001100 fghj=0101
`define SF_8B10B_D24_3_RDN 10'b1100110011 // abcdei=110011 fghj=0011
`define SF_8B10B_D24_3_RDP 10'b0011001100 // abcdei=001100 fghj=1100
`define SF_8B10B_D24_4_RDN 10'b0100110011 // abcdei=110011 fghj=0010
`define SF_8B10B_D24_4_RDP 10'b1011001100 // abcdei=001100 fghj=1101
`define SF_8B10B_D24_5_RDN 10'b0101110011 // abcdei=110011 fghj=1010
`define SF_8B10B_D24_5_RDP 10'b0101001100 // abcdei=001100 fghj=1010
`define SF_8B10B_D24_6_RDN 10'b0110110011 // abcdei=110011 fghj=0110
`define SF_8B10B_D24_6_RDP 10'b0110001100 // abcdei=001100 fghj=0110
`define SF_8B10B_D24_7_RDN 10'b1000110011 // abcdei=110011 fghj=0001
`define SF_8B10B_D24_7_RDP 10'b0111001100 // abcdei=001100 fghj=1110
`define SF_8B10B_D25_0_RDN 10'b1101011001 // abcdei=100110 fghj=1011
`define SF_8B10B_D25_0_RDP 10'b0010011001 // abcdei=100110 fghj=0100
`define SF_8B10B_D25_1_RDN 10'b1001011001 // abcdei=100110 fghj=1001 neutral
`define SF_8B10B_D25_1_RDP 10'b1001011001 // abcdei=100110 fghj=1001 neutral
`define SF_8B10B_D25_2_RDN 10'b1010011001 // abcdei=100110 fghj=0101 neutral
`define SF_8B10B_D25_2_RDP 10'b1010011001 // abcdei=100110 fghj=0101 neutral
`define SF_8B10B_D25_3_RDN 10'b0011011001 // abcdei=100110 fghj=1100
`define SF_8B10B_D25_3_RDP 10'b1100011001 // abcdei=100110 fghj=0011
`define SF_8B10B_D25_4_RDN 10'b1011011001 // abcdei=100110 fghj=1101
`define SF_8B10B_D25_4_RDP 10'b0100011001 // abcdei=100110 fghj=0010
`define SF_8B10B_D25_5_RDN 10'b0101011001 // abcdei=100110 fghj=1010 neutral
`define SF_8B10B_D25_5_RDP 10'b0101011001 // abcdei=100110 fghj=1010 neutral
`define SF_8B10B_D25_6_RDN 10'b0110011001 // abcdei=100110 fghj=0110 neutral
`define SF_8B10B_D25_6_RDP 10'b0110011001 // abcdei=100110 fghj=0110 neutral
`define SF_8B10B_D25_7_RDN 10'b0111011001 // abcdei=100110 fghj=1110
`define SF_8B10B_D25_7_RDP 10'b1000011001 // abcdei=100110 fghj=0001
`define SF_8B10B_D26_0_RDN 10'b1101011010 // abcdei=010110 fghj=1011
`define SF_8B10B_D26_0_RDP 10'b0010011010 // abcdei=010110 fghj=0100
`define SF_8B10B_D26_1_RDN 10'b1001011010 // abcdei=010110 fghj=1001 neutral
`define SF_8B10B_D26_1_RDP 10'b1001011010 // abcdei=010110 fghj=1001 neutral
`define SF_8B10B_D26_2_RDN 10'b1010011010 // abcdei=010110 fghj=0101 neutral
`define SF_8B10B_D26_2_RDP 10'b1010011010 // abcdei=010110 fghj=0101 neutral
`define SF_8B10B_D26_3_RDN 10'b0011011010 // abcdei=010110 fghj=1100
`define SF_8B10B_D26_3_RDP 10'b1100011010 // abcdei=010110 fghj=0011
`define SF_8B10B_D26_4_RDN 10'b1011011010 // abcdei=010110 fghj=1101
`define SF_8B10B_D26_4_RDP 10'b0100011010 // abcdei=010110 fghj=0010
`define SF_8B10B_D26_5_RDN 10'b0101011010 // abcdei=010110 fghj=1010 neutral
`define SF_8B10B_D26_5_RDP 10'b0101011010 // abcdei=010110 fghj=1010 neutral
`define SF_8B10B_D26_6_RDN 10'b0110011010 // abcdei=010110 fghj=0110 neutral
`define SF_8B10B_D26_6_RDP 10'b0110011010 // abcdei=010110 fghj=0110 neutral
`define SF_8B10B_D26_7_RDN 10'b0111011010 // abcdei=010110 fghj=1110
`define SF_8B10B_D26_7_RDP 10'b1000011010 // abcdei=010110 fghj=0001
`define SF_8B10B_D27_0_RDN 10'b0010011011 // abcdei=110110 fghj=0100
`define SF_8B10B_D27_0_RDP 10'b1101100100 // abcdei=001001 fghj=1011
`define SF_8B10B_D27_1_RDN 10'b1001011011 // abcdei=110110 fghj=1001
`define SF_8B10B_D27_1_RDP 10'b1001100100 // abcdei=001001 fghj=1001
`define SF_8B10B_D27_2_RDN 10'b1010011011 // abcdei=110110 fghj=0101
`define SF_8B10B_D27_2_RDP 10'b1010100100 // abcdei=001001 fghj=0101
`define SF_8B10B_D27_3_RDN 10'b1100011011 // abcdei=110110 fghj=0011
`define SF_8B10B_D27_3_RDP 10'b0011100100 // abcdei=001001 fghj=1100
`define SF_8B10B_D27_4_RDN 10'b0100011011 // abcdei=110110 fghj=0010
`define SF_8B10B_D27_4_RDP 10'b1011100100 // abcdei=001001 fghj=1101
`define SF_8B10B_D27_5_RDN 10'b0101011011 // abcdei=110110 fghj=1010
`define SF_8B10B_D27_5_RDP 10'b0101100100 // abcdei=001001 fghj=1010
`define SF_8B10B_D27_6_RDN 10'b0110011011 // abcdei=110110 fghj=0110
`define SF_8B10B_D27_6_RDP 10'b0110100100 // abcdei=001001 fghj=0110
`define SF_8B10B_D27_7_RDN 10'b1000011011 // abcdei=110110 fghj=0001
`define SF_8B10B_D27_7_RDP 10'b0111100100 // abcdei=001001 fghj=1110
`define SF_8B10B_D28_0_RDN 10'b1101011100 // abcdei=001110 fghj=1011
`define SF_8B10B_D28_0_RDP 10'b0010011100 // abcdei=001110 fghj=0100
`define SF_8B10B_D28_1_RDN 10'b1001011100 // abcdei=001110 fghj=1001 neutral
`define SF_8B10B_D28_1_RDP 10'b1001011100 // abcdei=001110 fghj=1001 neutral
`define SF_8B10B_D28_2_RDN 10'b1010011100 // abcdei=001110 fghj=0101 neutral
`define SF_8B10B_D28_2_RDP 10'b1010011100 // abcdei=001110 fghj=0101 neutral
`define SF_8B10B_D28_3_RDN 10'b0011011100 // abcdei=001110 fghj=1100
`define SF_8B10B_D28_3_RDP 10'b1100011100 // abcdei=001110 fghj=0011
`define SF_8B10B_D28_4_RDN 10'b1011011100 // abcdei=001110 fghj=1101
`define SF_8B10B_D28_4_RDP 10'b0100011100 // abcdei=001110 fghj=0010
`define SF_8B10B_D28_5_RDN 10'b0101011100 // abcdei=001110 fghj=1010 neutral
`define SF_8B10B_D28_5_RDP 10'b0101011100 // abcdei=001110 fghj=1010 neutral
`define SF_8B10B_D28_6_RDN 10'b0110011100 // abcdei=001110 fghj=0110 neutral
`define SF_8B10B_D28_6_RDP 10'b0110011100 // abcdei=001110 fghj=0110 neutral
`define SF_8B10B_D28_7_RDN 10'b0111011100 // abcdei=001110 fghj=1110
`define SF_8B10B_D28_7_RDP 10'b1000011100 // abcdei=001110 fghj=0001
`define SF_8B10B_D29_0_RDN 10'b0010011101 // abcdei=101110 fghj=0100
`define SF_8B10B_D29_0_RDP 10'b1101100010 // abcdei=010001 fghj=1011
`define SF_8B10B_D29_1_RDN 10'b1001011101 // abcdei=101110 fghj=1001
`define SF_8B10B_D29_1_RDP 10'b1001100010 // abcdei=010001 fghj=1001
`define SF_8B10B_D29_2_RDN 10'b1010011101 // abcdei=101110 fghj=0101
`define SF_8B10B_D29_2_RDP 10'b1010100010 // abcdei=010001 fghj=0101
`define SF_8B10B_D29_3_RDN 10'b1100011101 // abcdei=101110 fghj=0011
`define SF_8B10B_D29_3_RDP 10'b0011100010 // abcdei=010001 fghj=1100
`define SF_8B10B_D29_4_RDN 10'b0100011101 // abcdei=101110 fghj=0010
`define SF_8B10B_D29_4_RDP 10'b1011100010 // abcdei=010001 fghj=1101
`define SF_8B10B_D29_5_RDN 10'b0101011101 // abcdei=101110 fghj=1010
`define SF_8B10B_D29_5_RDP 10'b0101100010 // abcdei=010001 fghj=1010
`define SF_8B10B_D29_6_RDN 10'b0110011101 // abcdei=101110 fghj=0110
`define SF_8B10B_D29_6_RDP 10'b0110100010 // abcdei=010001 fghj=0110
`define SF_8B10B_D29_7_RDN 10'b1000011101 // abcdei=101110 fghj=0001
`define SF_8B10B_D29_7_RDP 10'b0111100010 // abcdei=010001 fghj=1110
`define SF_8B10B_D30_0_RDN 10'b0010011110 // abcdei=011110 fghj=0100
`define SF_8B10B_D30_0_RDP 10'b1101100001 // abcdei=100001 fghj=1011
`define SF_8B10B_D30_1_RDN 10'b1001011110 // abcdei=011110 fghj=1001
`define SF_8B10B_D30_1_RDP 10'b1001100001 // abcdei=100001 fghj=1001
`define SF_8B10B_D30_2_RDN 10'b1010011110 // abcdei=011110 fghj=0101
`define SF_8B10B_D30_2_RDP 10'b1010100001 // abcdei=100001 fghj=0101
`define SF_8B10B_D30_3_RDN 10'b1100011110 // abcdei=011110 fghj=0011
`define SF_8B10B_D30_3_RDP 10'b0011100001 // abcdei=100001 fghj=1100
`define SF_8B10B_D30_4_RDN 10'b0100011110 // abcdei=011110 fghj=0010
`define SF_8B10B_D30_4_RDP 10'b1011100001 // abcdei=100001 fghj=1101
`define SF_8B10B_D30_5_RDN 10'b0101011110 // abcdei=011110 fghj=1010
`define SF_8B10B_D30_5_RDP 10'b0101100001 // abcdei=100001 fghj=1010
`define SF_8B10B_D30_6_RDN 10'b0110011110 // abcdei=011110 fghj=0110
`define SF_8B10B_D30_6_RDP 10'b0110100001 // abcdei=100001 fghj=0110
`define SF_8B10B_D30_7_RDN 10'b1000011110 // abcdei=011110 fghj=0001
`define SF_8B10B_D30_7_RDP 10'b0111100001 // abcdei=100001 fghj=1110
`define SF_8B10B_D31_0_RDN 10'b0010110101 // abcdei=101011 fghj=0100
`define SF_8B10B_D31_0_RDP 10'b1101001010 // abcdei=010100 fghj=1011
`define SF_8B10B_D31_1_RDN 10'b1001110101 // abcdei=101011 fghj=1001
`define SF_8B10B_D31_1_RDP 10'b1001001010 // abcdei=010100 fghj=1001
`define SF_8B10B_D31_2_RDN 10'b1010110101 // abcdei=101011 fghj=0101
`define SF_8B10B_D31_2_RDP 10'b1010001010 // abcdei=010100 fghj=0101
`define SF_8B10B_D31_3_RDN 10'b1100110101 // abcdei=101011 fghj=0011
`define SF_8B10B_D31_3_RDP 10'b0011001010 // abcdei=010100 fghj=1100
`define SF_8B10B_D31_4_RDN 10'b0100110101 // abcdei=101011 fghj=0010
`define SF_8B10B_D31_4_RDP 10'b1011001010 // abcdei=010100 fghj=1101
`define SF_8B10B_D31_5_RDN 10'b0101110101 // abcdei=101011 fghj=1010
`define SF_8B10B_D31_5_RDP 10'b0101001010 // abcdei=010100 fghj=1010
`define SF_8B10B_D31_6_RDN 10'b0110110101 // abcdei=101011 fghj=0110
`define SF_8B10B_D31_6_RDP 10'b0110001010 // abcdei=010100 fghj=0110
`define SF_8B10B_D31_7_RDN 10'b1000110101 // abcdei=101011 fghj=0001
`define SF_8B10B_D31_7_RDP 10'b0111001010 // abcdei=010100 fghj=1110
`define SF_8B10B_K28_0_RDN 10'b0010111100 // abcdei=001111 fghj=0100
`define SF_8B10B_K28_0_RDP 10'b1101000011 // abcdei=110000 fghj=1011
`define SF_8B10B_K28_1_RDN 10'b1001111100 // abcdei=001111 fghj=1001
`define SF_8B10B_K28_1_RDP 10'b0110000011 // abcdei=110000 fghj=0110
`define SF_8B10B_K28_2_RDN 10'b1010111100 // abcdei=001111 fghj=0101
`define SF_8B10B_K28_2_RDP 10'b0101000011 // abcdei=110000 fghj=1010
`define SF_8B10B_K28_3_RDN 10'b1100111100 // abcdei=001111 fghj=0011
`define SF_8B10B_K28_3_RDP 10'b0011000011 // abcdei=110000 fghj=1100
`define SF_8B10B_K28_4_RDN 10'b0100111100 // abcdei=001111 fghj=0010
`define SF_8B10B_K28_4_RDP 10'b1011000011 // abcdei=110000 fghj=1101
`define SF_8B10B_K28_5_RDN 10'b0101111100 // abcdei=001111 fghj=1010
`define SF_8B10B_K28_5_RDP 10'b1010000011 // abcdei=110000 fghj=0101
`define SF_8B10B_K28_6_RDN 10'b0110111100 // abcdei=001111 fghj=0110
`define SF_8B10B_K28_6_RDP 10'b1001000011 // abcdei=110000 fghj=1001
`define SF_8B10B_K28_7_RDN 10'b0001111100 // abcdei=001111 fghj=1000
`define SF_8B10B_K28_7_RDP 10'b1110000011 // abcdei=110000 fghj=0111
`define SF_8B10B_K23_7_RDN 10'b0001010111 // abcdei=111010 fghj=1000
`define SF_8B10B_K23_7_RDP 10'b1110101000 // abcdei=000101 fghj=0111
`define SF_8B10B_K27_7_RDN 10'b0001011011 // abcdei=110110 fghj=1000
`define SF_8B10B_K27_7_RDP 10'b1110100100 // abcdei=001001 fghj=0111
`define SF_8B10B_K29_7_RDN 10'b0001011101 // abcdei=101110 fghj=1000
`define SF_8B10B_K29_7_RDP 10'b1110100010 // abcdei=010001 fghj=0111
`define SF_8B10B_K30_7_RDN 10'b0001011110 // abcdei=011110 fghj=1000
`define SF_8B10B_K30_7_RDP 10'b1110100001 // abcdei=100001 fghj=0111

`endif  // SF_8B10B_DEFS_VH
