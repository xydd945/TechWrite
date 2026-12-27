# DigWriter HDL IDE · GNU Make
VERILATOR ?= verilator
TOP ?=
SRC := $(wildcard *.sv *.v)
FLAGS := --timing --trace $(if $(TOP),--top-module $(TOP))
.PHONY: lint model build sim
lint: ## 检查语法和设计告警
	$(VERILATOR) --lint-only $(FLAGS) $(SRC)
model: ## 生成 C++ 模型
	$(VERILATOR) --cc $(FLAGS) $(SRC)
build: ## 编译可执行仿真模型
	$(VERILATOR) --binary -j 2 $(FLAGS) -o dw_sim $(SRC)
sim: build ## 运行测试平台
	./obj_dir/dw_sim
