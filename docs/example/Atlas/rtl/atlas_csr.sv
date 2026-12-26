// The demonstration interface has registered writes and combinational reads.
module atlas_csr (
  input  logic        adc_clk,
  input  logic        rst_n,
  input  logic        csr_wr,
  input  logic [12:0] csr_addr,
  input  logic [31:0] csr_wdata,
  input  logic [15:0] sample,
  input  logic        sample_valid,
  input  logic [31:0] count,
  output logic [31:0] csr_rdata,
  output logic        enable,
  output logic [1:0]  source,
  output logic        irq
);
  localparam logic [12:0] CAP_CTRL   = 13'h0000;
  localparam logic [12:0] CAP_STATUS = 13'h0004;
  localparam logic [12:0] CAP_COUNT  = 13'h0008;
  localparam logic [12:0] CAP_LAST   = 13'h000C;
  localparam logic [12:0] IRQ_MASK   = 13'h0040;
  localparam logic [12:0] IRQ_ACTIVE = 13'h0044;
  localparam logic [12:0] BOARD_ID   = 13'h1000;
  localparam logic [12:0] CAP_WIDTH  = 13'h1004;
  localparam logic [12:0] CLK_MHZ    = 13'h1008;

  logic irq_enable;
  assign irq = irq_enable && sample_valid;

  always_ff @(posedge adc_clk) begin
    if (!rst_n) begin
      enable     <= 1'b0;
      source     <= 2'd0;
      irq_enable <= 1'b0;
    end else if (csr_wr) begin
      if (csr_addr == CAP_CTRL) begin
        enable <= csr_wdata[0];
        source <= csr_wdata[2:1];
      end
      if (csr_addr == IRQ_MASK) irq_enable <= csr_wdata[0];
    end
  end

  always_comb begin
    case (csr_addr)
      CAP_CTRL:   csr_rdata = {29'b0, source, enable};
      CAP_STATUS: csr_rdata = {31'b0, sample_valid};
      CAP_COUNT:  csr_rdata = count;
      CAP_LAST:   csr_rdata = {16'b0, sample};
      IRQ_MASK:   csr_rdata = {31'b0, irq_enable};
      IRQ_ACTIVE: csr_rdata = {31'b0, irq};
      BOARD_ID:   csr_rdata = 32'h41544C53;
      CAP_WIDTH:  csr_rdata = 32'd16;
      CLK_MHZ:    csr_rdata = 32'd125;
      default:    csr_rdata = 32'b0;
    endcase
  end
endmodule
