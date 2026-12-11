// ============================================================
// 语言服务测试：智能补全 + 悬停提示
// 试这几件事：声明上悬停看注释、struct 成员悬停看所属域说明、
// 打字弹候选、驼峰缩写（sw → shift_tx 之类）、
// 注释和字符串里不该弹候选。
// ============================================================
`timescale 1ns / 1ps
`default_nettype none

package bus_pkg;
  localparam int unsigned ADDR_W = 12;
  localparam int unsigned DATA_W = 32;

  // 总线状态机编码
  typedef enum logic [1:0] {
    ST_IDLE  = 2'b00,
    ST_START = 2'b01,
    ST_BURST = 2'b10,
    ST_DONE  = 2'b11
  } bus_state_e;

  // SPI 控制寄存器
  // offset 0x0, width 32 bits, access RW, reset 0x0000_0000
  // 配置时钟分频、片选建立时间、极性与相位、收发使能。
  typedef struct packed {
    logic [15:0] clk_div;    // [31:16] 时钟分频系数
    logic [3:0]  cs_delay;   // [15:12] 片选建立时间
    logic [1:0]  cpol_cpha;  // [11:10] SPI 模式
    logic        lsb_first;  // [9:9]   低位先发
    logic        loopback;   // [8:8]   内部回环
    logic [7:0]  rsvd;       // [7:0]   保留
  } spi_ctrl_t;

  // SPI 状态寄存器
  // offset 0x4, width 32 bits, access RO, reset 0x0000_1000
  typedef struct packed {
    logic [23:0] rx_cnt;     // [31:8] 已接收字节数
    logic        tx_full;    // [7:7]  发送 FIFO 满
    logic        tx_empty;   // [6:6]  发送 FIFO 空
    logic        busy;       // [5:5]  传输进行中
    logic [4:0]  rsvd;       // [4:0]  保留
  } spi_stat_t;

  // 装下分频计数器需要的位宽
  function automatic int unsigned div_bits(input int unsigned div);
    return $clog2(div + 1);
  endfunction
endpackage : bus_pkg

interface spi_if (input logic clk);
  logic sclk;   // SPI 时钟，空闲为低
  logic mosi;   // 主出从入
  logic miso;   // 主入从出
  logic cs_n;   // 片选，低有效

  modport master (output sclk, mosi, cs_n, input clk, miso);
  modport slave  (input  sclk, mosi, cs_n, clk, output miso);
endinterface : spi_if

module spi_master #(
  parameter int unsigned FIFO_DEPTH = 16,        // 发送 FIFO 深度
  parameter int unsigned CLK_HZ     = 50_000_000 // 系统时钟频率
) (
  input  logic        clk,        // 系统时钟
  input  logic        rst_n,      // 复位，低有效
  input  logic [31:0] cfg_wdata,  // 配置写数据
  input  logic        cfg_we,     // 配置写使能
  input  logic        tx_push,    // 推入一个待发字节
  input  logic [7:0]  tx_data,    // 待发字节
  output logic        spi_sclk,   // 输出给 spi_if 的时钟
  output logic        spi_mosi,   // 主出从入
  input  logic        spi_miso,   // 主入从出
  output logic [3:0]  spi_cs_n    // 片选，低有效
);
  import bus_pkg::*;

  spi_ctrl_t   ctrl_q;    // 控制寄存器影子
  spi_stat_t   stat_q;    // 状态寄存器影子

  logic [7:0]  fifo_mem [0:FIFO_DEPTH-1];  // FIFO 存储体
  logic [4:0]  fifo_wptr;                  // 写指针
  logic [4:0]  fifo_rptr;                  // 读指针
  logic [4:0]  fifo_count;                 // 当前占用字节数

  logic [7:0]  shift_tx;   // 发送移位寄存器
  logic [7:0]  shift_rx;   // 接收移位寄存器
  logic [2:0]  bit_cnt;    // 位计数，0..7

  bus_state_e  state_q;    // 当前状态
  bus_state_e  state_d;    // 次态

  logic [15:0] div_cnt;    // 分频计数
  logic        sclk_en;    // 分频脉冲，一拍一个

  // 配置写入：整字打包进控制寄存器
  always_ff @(posedge clk or negedge rst_n) begin
    if (!rst_n) begin
      ctrl_q <= '0;
    end else if (cfg_we) begin
      ctrl_q <= spi_ctrl_t'(cfg_wdata);
    end
  end

  // 发送 FIFO 入队
  always_ff @(posedge clk or negedge rst_n) begin
    if (!rst_n) begin
      fifo_wptr  <= '0;
      fifo_count <= '0;
    end else if (tx_push && !stat_q.tx_full) begin
      fifo_mem[fifo_wptr[3:0]] <= tx_data;
      fifo_wptr  <= fifo_wptr + 1'b1;
      fifo_count <= fifo_count + 1'b1;
    end
  end

  // 状态机次态
  always_comb begin
    state_d = state_q;
    case (state_q)
      ST_IDLE:  if (fifo_count != 0) state_d = ST_START;
      ST_START: state_d = ST_BURST;
      ST_BURST: if (bit_cnt == 3'd7) state_d = ST_DONE;
      ST_DONE:  state_d = ST_IDLE;
      default:  state_d = ST_IDLE;
    endcase
  end

  always_ff @(posedge clk or negedge rst_n) begin
    if (!rst_n) state_q <= ST_IDLE;
    else        state_q <= state_d;
  end

  // SPI 时钟分频
  always_ff @(posedge clk or negedge rst_n) begin
    if (!rst_n) begin
      div_cnt <= '0;
      sclk_en <= 1'b0;
    end else if (div_cnt >= ctrl_q.clk_div) begin
      div_cnt <= '0;
      sclk_en <= 1'b1;
    end else begin
      div_cnt <= div_cnt + 1'b1;
      sclk_en <= 1'b0;
    end
  end

  // 状态回读
  always_ff @(posedge clk or negedge rst_n) begin
    if (!rst_n) stat_q <= '0;
    else stat_q <= spi_stat_t'({stat_q.rx_cnt, stat_q.tx_full,
                                fifo_count == 0, state_q != ST_IDLE, stat_q.rsvd});
  end

  assign spi_sclk = sclk_en & ctrl_q.loopback;
  assign spi_mosi = shift_tx[7];
  assign spi_cs_n = '1;

  // 下面两块专门用来验证「注释和字符串里不该弹候选」
  /*
     块注释：在这里敲 lo 或 ty，浮层不应出现。
     `define 和 $display 在这里也只是普通文本。
  */
  initial begin
    $display("spi_master: depth=%0d, clk=%0d Hz", FIFO_DEPTH, CLK_HZ);
    $display("只读测试：ctrl word = %h", cfg_wdata);
  end

  // 未使用信号的占位，避免 lint 噪声
  logic unused_ok;
  assign unused_ok = &{1'b0, shift_rx, fifo_rptr, spi_miso, ADDR_W, DATA_W,
                       div_bits(CLK_HZ)};
endmodule : spi_master
