"""Budgeted angr/Claripy exploration of a selected scalar function."""

import time


def solve_function(payload):
    import angr
    import claripy

    detail, request, path = payload["detail"], payload["request"], payload["path"]
    if any(op["opcode"] in {"CALL", "CALLIND", "CALLOTHER"} for op in detail["operations"]):
        raise ValueError("Scalar solver requires a function without external or indirect calls")
    project = angr.Project(path, auto_load_libs=False)
    if project.arch.name not in {"AMD64", "X86"}:
        raise ValueError("Scalar symbolic analysis currently supports x86 and x86-64")
    width = request["width"]
    if width > project.arch.bits:
        raise ValueError("Input width exceeds the architecture register width")
    input_value = claripy.BVS("vera_input", width)
    argument = claripy.ZeroExt(project.arch.bits - width, input_value)
    address = (
        int(detail["address"], 16) - int(detail["imagebase"], 16) + project.loader.main_object.mapped_base
    )
    sentinel = 0x60000000
    state = project.factory.call_state(
        address,
        argument,
        ret_addr=sentinel,
        prototype=angr.sim_type.SimTypeFunction(
            [angr.sim_type.SimTypeNum(project.arch.bits, signed=False)],
            angr.sim_type.SimTypeNum(project.arch.bits, signed=False),
        ),
        add_options={
            angr.options.ZERO_FILL_UNCONSTRAINED_MEMORY,
            angr.options.ZERO_FILL_UNCONSTRAINED_REGISTERS,
        },
    )
    manager = project.factory.simulation_manager(state)
    started = time.monotonic()
    steps = 0
    reason = "no satisfying return"
    solutions = []
    while manager.active and steps < request["instruction_budget"]:
        if time.monotonic() - started > request["timeout_seconds"]:
            reason = "timeout"
            break
        if len(manager.active) > request["maximum_states"]:
            reason = "state budget exceeded"
            break
        for candidate in list(manager.active):
            if candidate.addr == sentinel:
                manager.active.remove(candidate)
                expression = candidate.regs.rax if project.arch.bits == 64 else candidate.regs.eax
                constraint = expression[width - 1 : 0] == request["target"]
                if candidate.solver.satisfiable(extra_constraints=[constraint]):
                    candidates = candidate.solver.eval_upto(
                        input_value, request["maximum_solutions"], extra_constraints=[constraint]
                    )
                    solutions.extend(hex(value) for value in candidates)
                    reason = "satisfying return found"
        if solutions:
            break
        manager.step(num_inst=1)
        steps += 1
    if steps >= request["instruction_budget"] and not solutions:
        reason = "instruction budget exceeded"
    return {
        "engine": "angr / Claripy",
        "status": "satisfiable"
        if solutions
        else "unknown"
        if manager.active or manager.errored
        else "unsatisfiable_within_model",
        "reason": reason,
        "solutions": list(dict.fromkeys(solutions))[: request["maximum_solutions"]],
        "steps": steps,
        "active_states": len(manager.active),
        "errors": [str(e.error)[:300] for e in manager.errored[:4]],
        "elapsed_seconds": round(time.monotonic() - started, 3),
        "address": detail["address"],
        "width": width,
        "target": hex(request["target"]),
        "assumptions": [
            "One scalar argument under the platform calling convention.",
            "Uninitialized registers and memory are initialized to zero.",
            "Only the selected function is explored; external/indirect calls are rejected.",
            "Results establish constraints under this model, not universal program behavior.",
        ],
    }
