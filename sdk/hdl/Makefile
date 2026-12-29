# DigWriter HDL IDE · GNU Make
VERILATOR ?= verilator
YOSYS ?= yosys
TOP ?=
SRC := $(wildcard *.sv *.v)
INC :=
FLAGS := --timing --trace $(if $(TOP),--top-module $(TOP)) $(INC)
YOSYS_STEPS := proc; opt; fsm -nomap; memory -nomap; wreduce -memx; opt -full; techmap; opt -full; clean -purge
.PHONY: lint model build sim schematic
lint: ## 检查语法和设计告警
	$(VERILATOR) --lint-only $(FLAGS) $(SRC)
model: ## 生成 C++ 模型
	$(VERILATOR) --cc $(FLAGS) $(SRC)
build: ## 编译可执行仿真模型
	$(VERILATOR) --binary -j 2 $(FLAGS) -o dw_sim $(SRC)
sim: build ## 运行测试平台
	./obj_dir/dw_sim
schematic: ## Yosys · 生成 HDL 原理图
	$(YOSYS) -p 'read_verilog -sv $(INC) $(SRC); hierarchy $(if $(TOP),-top $(TOP),-auto-top); $(YOSYS_STEPS); write_json digwriter-netlist.json'
