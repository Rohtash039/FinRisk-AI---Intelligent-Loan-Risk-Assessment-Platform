import { Database, FileSearch, Layers, ShieldCheck, Sparkles } from 'lucide-react';
import brandMark from '../../assets/brand-mark.svg';

/**
 * Decorative, non-numeric feature bars inspired by FinRisk AI's TreeSHAP panel.
 * Strictly illustrative visual preview — never presents fabricated SHAP values.
 */
const ILLUSTRATIVE_FACTORS = [
  { label: 'Annual Income', side: 'negative', widthPct: 58 },
  { label: 'Credit Score', side: 'negative', widthPct: 72 },
  { label: 'Debt-to-Income Ratio', side: 'positive', widthPct: 64 },
  { label: 'Employment Years', side: 'negative', widthPct: 40 },
  { label: 'Credit History', side: 'negative', widthPct: 52 },
  { label: 'Loan Amount', side: 'positive', widthPct: 46 },
];

const INTELLIGENCE_ITEMS = [
  { icon: Sparkles, label: 'Gemini Embeddings' },
  { icon: Database, label: 'MongoDB Atlas Vector Search' },
  { icon: FileSearch, label: 'Grounded AI Insights' },
];

const STACK_LABELS = ['XGBoost', 'TreeSHAP', 'Gemini', 'LangGraph'];

function FinRiskShowcasePanel() {
  return (
    <div className="relative flex h-full flex-col justify-between overflow-hidden rounded-[16px] bg-[#111827] px-5 py-5 text-white sm:px-7 sm:py-6">
      {/* Subtle ambient glow (restrained blue + muted teal) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full opacity-25 blur-3xl"
        style={{ background: 'radial-gradient(circle, #2864D7 0%, transparent 70%)' }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -left-20 h-60 w-60 rounded-full opacity-15 blur-3xl"
        style={{ background: 'radial-gradient(circle, #4B9B91 0%, transparent 70%)' }}
      />

      {/* Editorial Header */}
      <div className="relative z-10 mx-auto max-w-sm text-center">
        <p className="text-[10px] font-medium uppercase tracking-[0.22em] text-[#94A3B8]">
          Financial Intelligence
        </p>
        <h2 className="mt-1.5 text-[22px] font-semibold leading-[1.16] tracking-[-0.025em] text-white xl:text-[26px]">
          See risk clearly.
          <br />
          Lend confidently.
        </h2>
        <p className="mx-auto mt-1.5 max-w-[330px] text-[11.5px] leading-snug text-[#94A3B8]">
          Credit insights, explainable predictions and grounded financial intelligence — in one
          workspace.
        </p>
      </div>

      {/* Compact Layered Product Preview */}
      <div className="relative z-10 mx-auto my-3 w-full max-w-[375px] xl:my-4">
        <div className="relative rounded-[16px] border border-white/[0.09] bg-[#161F30]/95 p-3.5 shadow-[0_20px_50px_-20px_rgba(0,0,0,0.65)]">
          {/* Top bar */}
          <div className="flex items-center justify-between border-b border-white/[0.07] pb-2.5">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[#2864D7]/20 text-[#6094F4]">
                <Layers className="h-3.5 w-3.5" strokeWidth={1.8} />
              </span>
              <div>
                <p className="text-[11px] font-semibold leading-none text-white/95">
                  Credit Risk Assessment
                </p>
                <p className="mt-0.5 text-[9.5px] leading-none text-[#8B95A7]">
                  Model: XGBoost v1.0.0
                </p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full border border-[#4B9B91]/30 bg-[#4B9B91]/10 px-2 py-0.5 text-[9.5px] font-medium text-[#7BC4BB]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#4B9B91]" />
              Decision Support
            </span>
          </div>

          {/* Non-numeric Probability Track */}
          <div className="mt-2.5 rounded-lg border border-white/[0.06] bg-[#0F1624]/80 px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-medium text-[#CBD5E1]">Risk Probability</span>
              <span className="text-[9.5px] font-medium text-[#8B95A7]">Illustrative Preview</span>
            </div>
            <div className="relative mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
              <div
                className="h-full w-[58%] rounded-full"
                style={{ background: 'linear-gradient(90deg, #4B9B91 0%, #2864D7 100%)' }}
              />
              <div
                aria-hidden="true"
                className="absolute inset-y-0 left-[44%] w-[2px] bg-white/75"
              />
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[9px] text-[#7B8698]">
              <span>Lower risk</span>
              <span>Threshold</span>
              <span>Elevated risk</span>
            </div>
          </div>

          {/* SHAP-inspired Explainability Bars */}
          <div className="mt-2.5 rounded-lg border border-white/[0.06] bg-[#0F1624]/60 px-3 py-2.5">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-semibold text-white/90">Risk Factors</span>
              <span className="text-[9px] font-medium text-[#7B8698]">Explainable ML insights</span>
            </div>

            <div className="space-y-1.5">
              {ILLUSTRATIVE_FACTORS.map((factor) => {
                const isNegative = factor.side === 'negative';
                return (
                  <div
                    key={factor.label}
                    className="grid grid-cols-[112px_1fr] items-center gap-2"
                  >
                    <span className="truncate text-[9.5px] text-[#AEB7C6]">{factor.label}</span>
                    <div className="relative grid h-2 grid-cols-2 items-center">
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-y-[-1px] left-1/2 w-px bg-white/15"
                      />
                      <div className="flex justify-end pr-0.5">
                        {isNegative ? (
                          <span
                            className="h-1.5 rounded-l-full bg-[#4B9B91]/85"
                            style={{ width: `${factor.widthPct}%` }}
                          />
                        ) : null}
                      </div>
                      <div className="flex justify-start pl-0.5">
                        {!isNegative ? (
                          <span
                            className="h-1.5 rounded-r-full bg-[#4C82E8]/90"
                            style={{ width: `${factor.widthPct}%` }}
                          />
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-2 flex items-center justify-end gap-3 border-t border-white/[0.05] pt-1.5 text-[9px] text-[#7B8698]">
              <span className="inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-[#4B9B91]" />
                Reduces risk
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-[#4C82E8]" />
                Increases risk
              </span>
            </div>
          </div>
        </div>

        {/* Floating Badges — compact inline row on smaller screens, overlapping on xl+ */}
        <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:block">
          <div className="flex items-center gap-2 rounded-xl border border-white/[0.12] bg-[#1B2538]/95 px-2.5 py-1.5 shadow-[0_12px_28px_-10px_rgba(0,0,0,0.6)] xl:absolute xl:-left-11 xl:top-[26%]">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#2864D7]/20 text-[#72A3F8]">
              <ShieldCheck className="h-3 w-3" strokeWidth={1.85} />
            </span>
            <div className="leading-tight">
              <p className="text-[10px] font-semibold text-white">XGBoost v1.0.0</p>
              <p className="text-[8.5px] text-[#8B95A7]">Calibrated Engine</p>
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.12] bg-[#1B2538]/95 px-3 py-2 shadow-[0_16px_36px_-12px_rgba(0,0,0,0.65)] xl:absolute xl:-bottom-5 xl:-right-9 xl:w-[202px]">
            <p className="text-[10px] font-semibold text-white">Document Intelligence</p>
            <ul className="mt-1.5 space-y-1">
              {INTELLIGENCE_ITEMS.map(({ icon: Icon, label }) => (
                <li key={label} className="flex items-center gap-1.5 text-[9.5px] text-[#B8C2D1]">
                  <Icon className="h-2.5 w-2.5 shrink-0 text-[#4B9B91]" strokeWidth={1.85} />
                  <span className="truncate">{label}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      {/* Bottom Technology Indicator Strip */}
      <div className="relative z-10 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-0.5 border-t border-white/[0.06] pt-3 text-[10.5px] font-medium tracking-[0.06em] text-[#7D8798]">
        {STACK_LABELS.map((label, idx) => (
          <span key={label} className="inline-flex items-center gap-2.5">
            {idx > 0 ? (
              <span aria-hidden="true" className="text-white/20">
                ·
              </span>
            ) : null}
            <span>{label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export function AuthLayout({ title, subtitle, children, footer }) {
  return (
    <div
      className="flex min-h-screen w-full items-center justify-center overflow-x-hidden px-3 py-3 sm:px-5 sm:py-4 lg:h-screen lg:overflow-hidden"
      style={{
        backgroundColor: '#EAE8E3',
        backgroundImage:
          'linear-gradient(rgba(23,32,51,0.03) 1px, transparent 1px), linear-gradient(90deg, rgba(23,32,51,0.03) 1px, transparent 1px)',
        backgroundSize: '44px 44px',
      }}
    >
      {/* Compact Rounded Outer Split Container — fits 1280×720+ with ZERO scroll */}
      <div className="grid w-full max-w-[1160px] grid-cols-1 overflow-hidden rounded-[22px] border border-[#E7E5E0] bg-white/80 p-2 shadow-[0_24px_60px_-28px_rgba(17,24,39,0.28)] sm:p-2.5 lg:h-[min(calc(100vh-32px),668px)] lg:w-[92vw] lg:grid-cols-[46%_54%]">
        {/* Left Panel — Warm Ivory Authentication Column */}
        <main className="flex flex-col justify-between rounded-[16px] bg-[#F7F6F2] px-5 py-5 sm:px-8 sm:py-6 lg:rounded-r-none lg:px-10 lg:py-5">
          {/* Brand Header */}
          <div className="flex items-center gap-2.5">
            <img src={brandMark} alt="FinRisk AI" className="h-7 w-7 rounded-lg shadow-sm" />
            <div className="leading-tight">
              <p className="text-[14.5px] font-semibold tracking-tight text-[#172033]">
                FinRisk AI
              </p>
              <p className="text-[10px] font-medium text-[#72777F]">
                Intelligent Loan Risk Assessment
              </p>
            </div>
          </div>

          {/* Vertically Centered Compact Auth Form */}
          <div className="mx-auto my-5 w-full max-w-[348px] lg:my-0">
            <div className="mb-3.5">
              <h1 className="text-[24px] font-semibold leading-[1.14] tracking-[-0.025em] text-[#172033] sm:text-[26px]">
                {title}
              </h1>
              {subtitle ? (
                <p className="mt-1 text-[12px] leading-snug text-[#72777F]">{subtitle}</p>
              ) : null}
            </div>

            {children}

            {footer ? (
              <div className="mt-3 text-center text-[12px] text-[#72777F]">{footer}</div>
            ) : null}
          </div>

          {/* Subtle Bottom Note */}
          <p className="text-[10px] text-[#8E939B]">
            HTTP-only JWT sessions · Role-based workspace access
          </p>
        </main>

        {/* Right Panel — Deep Charcoal/Navy Financial Intelligence Showcase */}
        <aside aria-label="FinRisk AI platform preview" className="mt-2.5 lg:mt-0 lg:pl-2.5">
          <FinRiskShowcasePanel />
        </aside>
      </div>
    </div>
  );
}
