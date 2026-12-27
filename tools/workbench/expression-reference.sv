// Known-value cross check. X/Z cases are tested separately without
// depending on a two-state simulator to preserve unknowns.
module expression_reference;
  logic [7:0] a, b, sum8, mix, pick;
  logic [8:0] sum9;
  logic signed [7:0] lhs, rhs, shifted, signed_sum;
  logic [3:0][1:0][15:0] iq;
  logic [15:0] prod;
  initial begin
    iq = 128'h0080_0070_0060_0050_0040_0030_0020_0010;
    for (int unsigned j = 0; j < 128; j++) begin
      a=8'(250+j*13);
      b=8'(10+j*5);
      lhs=$signed(a);
      rhs=$signed(b);
      sum8=a+b;
      sum9=a+b;
      prod=a*b;
      signed_sum=lhs+rhs;
      shifted=lhs >>> 3;
      mix={b[1:0],a[7:3],b[7]} ^ (a & ~b);
      pick=(lhs<rhs) ? a : b;
      $display("DATA %02x %02x %02x %03x %04x %02x %02x %02x %02x %04x",a,b,sum8,sum9,prod,signed_sum,shifted,mix,pick,iq[1][0]);
    end
    $finish;
  end
endmodule
