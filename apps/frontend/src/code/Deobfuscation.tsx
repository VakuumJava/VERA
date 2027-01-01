import type { ReactNode } from "react";
import { Sparkles } from "lucide-react";
import { useIntelligence } from "../lib/queries";
import { useWorkspace } from "../lib/store";
import type { Address } from "../lib/types";
import { ErrorState, Loading, Status } from "../ui/Common";

function Section({
  title,
  label = title,
  basis,
  empty,
  children,
}: {
  title: string;
  label?: string;
  /** What the findings rest on: a proof or a heuristic. */
  basis: string;
  empty: string;
  children: ReactNode[];
}) {
  return (
    <section className="deobf-section" aria-label={label}>
      <header>
        <h4>{title}</h4>
        <span className="muted">{basis}</span>
      </header>
      {children.length ? (
        children
      ) : (
        <p className="muted deobf-empty">{empty}</p>
      )}
    </section>
  );
}

function Place({
  address,
  title,
  op,
}: {
  address: Address;
  title?: string;
  op?: string;
}) {
  const set = useWorkspace((s) => s.set);
  return (
    <button
      className="text-link mono"
      title={title}
      onClick={() => set(op ? { address, selectedOp: op } : { address })}
    >
      {address}
    </button>
  );
}

/** Rewrites and dead branches that were proven, and likely dispatchers. */
export function Deobfuscation() {
  const query = useIntelligence(true);
  return (
    <div className="scroll-pane clean-pane">
      <div className="analysis-note">
        <Sparkles size={16} />
        <div>
          <strong>Deobfuscation report</strong>
          <p>
            Proven bit-vector rewrites, opaque branches and unreachable blocks
            from Hex-Rays microcode and Z3. State-machine dispatchers are
            labelled heuristic. Original pseudocode stays in RAW.
          </p>
        </div>
      </div>
      {query.isPending ? (
        <Loading>Proving rewrites and branch conditions…</Loading>
      ) : query.isError ? (
        <ErrorState error={query.error} />
      ) : (
        <Findings found={query.data} />
      )}
    </div>
  );
}

type Found = NonNullable<ReturnType<typeof useIntelligence>["data"]>;

function Findings({ found }: { found: Found }) {
  const set = useWorkspace((s) => s.set);
  const rewrites = found.simplifications,
    predicates = found.opaque_predicates ?? [],
    unreachable = found.unreachable_blocks ?? [],
    machines = found.state_machines ?? [];
  const totals: [number, string][] = [
    [rewrites.length, "proven rewrites"],
    [predicates.length, "opaque predicates"],
    [unreachable.length, "unreachable blocks"],
    [machines.length, "dispatcher candidates"],
  ];
  return (
    <>
      <div className="deobf-summary">
        {totals.map(([count, name]) => (
          <span key={name}>
            <strong>{count}</strong> {name}
          </span>
        ))}
      </div>
      {!!found.limits?.length && (
        <div className="deobf-limit" role="status">
          {found.limits.map((limit) => (
            <p key={limit}>{limit}</p>
          ))}
        </div>
      )}
      <Section
        title="Expression rewrites"
        label="Proven expression rewrites"
        basis="proven"
        empty="No proven expression rewrites in this function."
      >
        {rewrites.map((rewrite) => (
          <article className="rewrite" key={rewrite.id}>
            <header>
              <Place
                address={rewrite.address}
                op={rewrite.id}
                title="Show operation address"
              />
              <Status value={rewrite.verification} />
            </header>
            <pre className="before">− {rewrite.before}</pre>
            <pre className="after">+ {rewrite.after}</pre>
            <p>{rewrite.explanation}</p>
          </article>
        ))}
      </Section>
      <Section
        title="Opaque predicates"
        basis="proven"
        empty="No branch condition was proven constant."
      >
        {predicates.map((predicate) => (
          <article className="rewrite deobf-card" key={predicate.id}>
            <header>
              <Place
                address={predicate.address}
                op={predicate.id}
                title="Show branch address"
              />
              <Status value={predicate.verification} />
            </header>
            <code className="deobf-condition">{predicate.condition}</code>
            <p className="deobf-outcome">
              Always{" "}
              {predicate.condition_value === "nonzero" ? "nonzero" : "zero"} ·
              taken {[predicate.taken].flat().join(", ")}
            </p>
            <p>{predicate.explanation}</p>
            {predicate.dead_blocks.length > 0 && (
              <p className="muted">
                Dead successor blocks: {predicate.dead_blocks.join(", ")}
              </p>
            )}
          </article>
        ))}
      </Section>
      <Section
        title="Unreachable blocks"
        basis="after proven edges"
        empty="Every CFG block is reachable after proven opaque edges are removed."
      >
        {unreachable.length
          ? [
              <ul className="deobf-list" key="blocks">
                {unreachable.map((item) => (
                  <li key={item.block}>
                    <Place address={item.address} />
                    <span className="muted">
                      block {item.block} · {item.instructions} instructions
                    </span>
                    <p>{item.reason}</p>
                  </li>
                ))}
              </ul>,
            ]
          : []}
      </Section>
      <Section
        title="State-machine dispatchers"
        basis="heuristic"
        empty="No loop-carried constant dispatcher matched the heuristic."
      >
        {machines.map((machine) => (
          <article
            className="rewrite deobf-card"
            key={machine.address + machine.block}
          >
            <header>
              <Place
                address={machine.address}
                title="Show dispatcher address"
              />
              <Status value={machine.verification} />
            </header>
            <div className="deobf-meta">
              <code>{machine.variable}</code>
              {machine.states.map((value) => (
                <span className="state-chip" key={value}>
                  {value}
                </span>
              ))}
            </div>
            <div className="deobf-comparisons">
              {machine.comparisons.map((comparison) => (
                <button
                  key={comparison.address + comparison.value}
                  className="text-link mono"
                  title={"Show comparison at " + comparison.address}
                  onClick={() => set({ address: comparison.address })}
                >
                  {comparison.address} {comparison.operator} {comparison.value}
                </button>
              ))}
            </div>
            <p>{machine.explanation}</p>
          </article>
        ))}
      </Section>
    </>
  );
}
