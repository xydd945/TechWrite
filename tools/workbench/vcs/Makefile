# Standalone Linux smoke test. The two *-fail targets MUST fail.
VCS ?= vcs
SIMV ?= ./simv
FLAGS := -full64 -sverilog -timescale=1ns/1ps -f rtl.f -top tb

.PHONY: vcs-build vcs-sim vcs-compile-fail vcs-runtime-fail vcs-status-probe
vcs-build: ## Compile, elaborate and link
	$(VCS) $(FLAGS) -o simv

vcs-sim: ## Run after vcs-build and write capture.vcd
	$(SIMV) -no_save -exitstatus

vcs-compile-fail: ## Negative control, do not replace the good executable
	$(VCS) $(FLAGS) +define+DW_SYNTAX_TEST -o bad_simv

vcs-runtime-fail: ## Negative control, propagate $fatal
	$(SIMV) -no_save -exitstatus +NEGATIVE_TEST

vcs-status-probe: ## Intentional Fatal without -exitstatus, test the UI warning
	$(SIMV) -no_save +NEGATIVE_TEST
