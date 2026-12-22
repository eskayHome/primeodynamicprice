import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { TariffRegionId } from '../types/tariff';

interface ApiAndHostingGuideProps {
  region: TariffRegionId;
  todayDate: string;
  tomorrowDate: string;
}

function CopyableCodeBlock({
  label,
  code,
}: {
  label: string;
  code: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure in restricted iframes
    }
  };

  return (
    <div className="border border-slate-200 rounded-md overflow-hidden bg-slate-950 text-slate-100">
      <div className="flex items-center justify-between px-4 py-2 bg-slate-900 border-b border-slate-800 text-xs">
        <span className="text-slate-300 font-medium">{label}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white transition-colors cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-400" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-4 text-xs font-mono leading-relaxed overflow-x-auto text-slate-200">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export default function ApiAndHostingGuide({
  region,
  todayDate,
  tomorrowDate,
}: ApiAndHostingGuideProps) {
  const curlSample = `curl "https://tarife.primeo-energie.ch/api/v1/tariffs?start_timestamp=${todayDate}T00:00:00%2B01:00&end_timestamp=${tomorrowDate}T00:00:00%2B01:00&tariff_name=${region}"`;

  const haYamlSample = `# Home Assistant configuration.yaml — Live Primeo Tariff (${region})
rest:
  - resource_template: >-
      https://tarife.primeo-energie.ch/api/v1/tariffs?start_timestamp={{ now().strftime('%Y-%m-%d') }}T00:00:00%2B01:00&end_timestamp={{ (now() + timedelta(days=1)).strftime('%Y-%m-%d') }}T00:00:00%2B01:00&tariff_name=${region}
    scan_interval: 900
    sensor:
      - name: "Primeo Wangen Current Tariff"
        unit_of_measurement: "CHF/kWh"
        value_template: >-
          {% set current = now().strftime('%Y-%m-%dT%H:') + '%02d' % ((now().minute // 15) * 15) %}
          {% set slot = value_json.prices | selectattr('start_timestamp', 'search', current) | list | first %}
          {{ slot.integrated[0].value if slot else 'unknown' }}`;

  const cloudRunSnippet = `# Deploy this exact Express + React app to Google Cloud Run (Zurich region)
gcloud run deploy primeo-pulse \\
  --source . \\
  --region europe-west6 \\
  --allow-unauthenticated \\
  --min-instances 0 \\
  --max-instances 1`;

  return (
    <div className="space-y-8">
      {/* Section 1: Regional Analysis for Wangen bei Olten */}
      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <h2 className="text-lg font-semibold text-slate-900">
          01. How Primeo Energie Dynamic Pricing Works in Wangen bei Olten (4612 SO)
        </h2>
        <p className="text-sm text-slate-600 mt-2 max-w-3xl leading-relaxed">
          Wangen bei Olten lies in the <strong className="text-slate-900">AVAG (Aare Versorgungs AG)</strong> distribution network, operationally managed by <strong className="text-slate-900">Primeo Energie</strong>. Primeo publishes official 15-minute tariff schedules via an open, unauthenticated JSON REST API — covering both historical dates and day-ahead forecasts.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-6 pt-6 border-t border-slate-100 text-sm">
          <div>
            <h3 className="font-semibold text-slate-900">Tariff Structure (2026 → 2027)</h3>
            <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
              Under <strong>Primeo NetzDynamisch (2026)</strong>, the grid usage layer (<code>grid_usage</code>) varies dynamically in 15-minute steps based on forecasted grid congestion, while energy (<code>electricity</code>) and federal levies remain fixed. From <strong>1 January 2027</strong>, <strong>Primeo Dynamisch</strong> couples both grid usage and energy to hourly spot markets.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-slate-900">Checking Your Exact Grid Code</h3>
            <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
              Most households in 4612 Wangen bei Olten use <code>NetzDynamischAVAG</code>. Check the grid operator line on your Primeo invoice: if it states <em>AVAG</em>, keep <code>NetzDynamischAVAG</code>; if it states <em>Primeo Netz AG</em> directly, switch the region selector above to <code>NetzDynamisch</code>.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-slate-900">Publication & Historical Access</h3>
            <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
              Next-day 15-minute prices are published daily by <strong>17:35–18:00 CET</strong>. Historical data is directly queryable by passing past ISO-8601 dates to <code>start_timestamp</code> and <code>end_timestamp</code> — no API key or login required.
            </p>
          </div>
        </div>

        <div className="mt-6 space-y-4">
          <CopyableCodeBlock
            label={`Direct Primeo Energie Public API Request (${region})`}
            code={curlSample}
          />
        </div>
      </section>

      {/* Section 2: Best Options to Run This Web App */}
      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="max-w-3xl">
          <h2 className="text-lg font-semibold text-slate-900">
            02. Best Options to Host & Run This Web App
          </h2>
          <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
            Primeo Energie&apos;s API allows cross-origin browser requests (<code>Access-Control-Allow-Origin: *</code>), so this app automatically switches to direct browser fetching on static hosts like GitHub Pages while using the Express cache proxy when running on Node.js.
          </p>
        </div>

        <div className="overflow-x-auto mt-6">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-y border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                <th className="py-3 px-4">Hosting Option</th>
                <th className="py-3 px-4">Best For</th>
                <th className="py-3 px-4">Est. Cost</th>
                <th className="py-3 px-4">API Mode</th>
                <th className="py-3 px-4">Smart-Home Control</th>
                <th className="py-3 px-4">Setup Effort</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              <tr className="bg-teal-50/40">
                <td className="py-3.5 px-4 font-semibold text-slate-900">
                  GitHub Pages (Static + Actions)
                  <span className="block text-[11px] font-medium text-teal-800 mt-0.5">
                    Simplest free public URL · workflow pre-configured
                  </span>
                </td>
                <td className="py-3.5 px-4">
                  Zero-maintenance personal dashboard with HTTPS on phone &amp; desktop
                </td>
                <td className="py-3.5 px-4 font-mono tabular-nums text-emerald-700 font-medium">
                  CHF 0 / mo
                  <span className="block font-sans text-[11px] text-slate-500 font-normal">
                    Free forever
                  </span>
                </td>
                <td className="py-3.5 px-4">Direct browser fetch</td>
                <td className="py-3.5 px-4">Manual view &amp; CSV</td>
                <td className="py-3.5 px-4">2 min (enable Pages)</td>
              </tr>
              <tr>
                <td className="py-3.5 px-4 font-semibold text-slate-900">
                  Google Cloud Run (Zurich · europe-west6)
                  <span className="block text-[11px] font-medium text-slate-500 mt-0.5">
                    Best with shared server-side caching
                  </span>
                </td>
                <td className="py-3.5 px-4">
                  Running the full Express + React stack with low Swiss latency
                </td>
                <td className="py-3.5 px-4 font-mono tabular-nums text-emerald-700 font-medium">
                  CHF 0 / mo
                  <span className="block font-sans text-[11px] text-slate-500 font-normal">
                    Free tier · scale-to-zero
                  </span>
                </td>
                <td className="py-3.5 px-4">Built-in (server.ts)</td>
                <td className="py-3.5 px-4">Manual / Webhook</td>
                <td className="py-3.5 px-4">5 min (1 CLI command)</td>
              </tr>
              <tr>
                <td className="py-3.5 px-4 font-semibold text-slate-900">
                  Raspberry Pi / NAS (Docker + Home Assistant)
                  <span className="block text-[11px] font-medium text-slate-500 mt-0.5">
                    Recommended for automatic EV &amp; heat pump control
                  </span>
                </td>
                <td className="py-3.5 px-4">
                  Automatic load shifting via Home Assistant or evcc on home LAN
                </td>
                <td className="py-3.5 px-4 font-mono tabular-nums text-emerald-700 font-medium">
                  CHF 0 / mo
                  <span className="block font-sans text-[11px] text-slate-500 font-normal">
                    Uses local hardware
                  </span>
                </td>
                <td className="py-3.5 px-4">Built-in (Docker)</td>
                <td className="py-3.5 px-4 font-medium text-slate-900">
                  Full automation (Wallbox, SG-Ready)
                </td>
                <td className="py-3.5 px-4">15 min (Docker Compose)</td>
              </tr>
              <tr>
                <td className="py-3.5 px-4 font-semibold text-slate-900">
                  Vercel / Cloudflare Pages
                </td>
                <td className="py-3.5 px-4">
                  Git-push personal dashboard with instant global edge CDN
                </td>
                <td className="py-3.5 px-4 font-mono tabular-nums text-emerald-700 font-medium">
                  CHF 0 / mo
                  <span className="block font-sans text-[11px] text-slate-500 font-normal">
                    Hobby free tier
                  </span>
                </td>
                <td className="py-3.5 px-4">Direct or Function</td>
                <td className="py-3.5 px-4">Manual / Webhook</td>
                <td className="py-3.5 px-4">3 min (connect repo)</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="mt-5 p-4 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700 leading-relaxed">
          <p className="font-semibold text-slate-900 mb-1">Deploying to GitHub Pages (3 steps)</p>
          <ol className="list-decimal list-inside space-y-1">
            <li>Push this repository to GitHub (the included <code>.github/workflows/deploy-pages.yml</code> handles the build automatically).</li>
            <li>In GitHub, open <strong>Settings → Pages → Build and deployment</strong> and set Source to <strong>GitHub Actions</strong>.</li>
            <li>Wait ~1 minute for the workflow on <code>main</code> to finish — your live dashboard will publish at <code>https://&lt;username&gt;.github.io/&lt;repo&gt;/</code>.</li>
          </ol>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 mt-6">
          <CopyableCodeBlock
            label="Cloud Run Deployment (Zurich Data Center)"
            code={cloudRunSnippet}
          />
          <CopyableCodeBlock
            label="Home Assistant Live Sensor (Optional Automation)"
            code={haYamlSample}
          />
        </div>
      </section>
    </div>
  );
}
