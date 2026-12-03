import { onRequestPost as submitSafetyReport } from '../api/reports/submit';
import type { KVNamespaceLike } from '../_lib/ageVerification';
import { SAFETY_CATEGORY_OPTIONS, normalizeSafetyCategory, type SafetyTargetType } from '../../shared/safety';
import { escapeHtml, safetyHtml } from './_html';

interface Env {
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  RATE_LIMIT_SECRET?: string;
  RATE_LIMITS?: KVNamespaceLike;
}

const TARGET_TYPES: SafetyTargetType[] = ['video', 'comment', 'profile', 'ad'];

function targetFromValue(type: SafetyTargetType, rawValue: string): string {
  const value = rawValue.trim();
  try {
    const url = new URL(value);
    if (type === 'video') {
      return url.searchParams.get('v') || url.pathname.match(/^\/watch\/([\w-]+)\/?$/)?.[1] || value;
    }
    if (type === 'profile') return url.searchParams.get('channel') || value;
  } catch {
    // An ID is also a supported input.
  }
  return value;
}

function renderForm(values: Record<string, string> = {}, error?: string): Response {
  const categories = SAFETY_CATEGORY_OPTIONS.map((option) => `
    <option value="${option.value}" ${values.category === option.value ? 'selected' : ''}>${escapeHtml(option.label)}</option>
  `).join('');
  const targets = TARGET_TYPES.map((target) => `
    <option value="${target}" ${values.targetType === target ? 'selected' : ''}>${target[0].toUpperCase()}${target.slice(1)}</option>
  `).join('');

  return safetyHtml('Report', `
    <h1>Report a Pulse safety concern</h1>
    <p>No account is required. Use a Pulse link or the ID shown in the app. Fields marked required must be completed.</p>
    ${error ? `<div class="card error" role="alert">${escapeHtml(error)}</div>` : ''}
    <form method="post" action="/safety/report">
      <label for="targetType">What are you reporting?</label>
      <select id="targetType" name="targetType" required>${targets}</select>

      <label for="targetValue">Pulse link or ID</label>
      <input id="targetValue" name="targetValue" value="${escapeHtml(values.targetValue)}" maxlength="500" required placeholder="https://pulse.video/watch/…">
      <p class="hint">For a comment or ad, enter the identifier shown in the app.</p>

      <label for="category">Reason</label>
      <select id="category" name="category" required>${categories}</select>

      <label for="details">Additional details <span class="hint">(optional)</span></label>
      <textarea id="details" name="details" maxlength="4000" placeholder="Tell us what happened. Avoid unnecessary sensitive information.">${escapeHtml(values.details)}</textarea>

      <fieldset class="card">
        <legend>Risk information</legend>
        <label class="check"><input type="checkbox" name="involvesReporter" value="yes" ${values.involvesReporter === 'yes' ? 'checked' : ''}>This content involves me</label>
        <label class="check"><input type="checkbox" name="childMayBeInvolved" value="yes" ${values.childMayBeInvolved === 'yes' ? 'checked' : ''}>A child may be involved</label>
        <label class="check"><input type="checkbox" name="privateInformationExposed" value="yes" ${values.privateInformationExposed === 'yes' ? 'checked' : ''}>Private or identifying information is exposed</label>
        <label class="check"><input type="checkbox" name="immediateRisk" value="yes" ${values.immediateRisk === 'yes' ? 'checked' : ''}>There is an immediate threat or risk of further harm</label>
      </fieldset>

      <div class="card alert"><strong>Before submitting</strong><p class="small">The reported account will not be told who submitted this report. Submission does not guarantee removal; Pulse reviews the available information against its safety rules.</p></div>
      <button type="submit">Submit safety report</button>
    </form>
    <a class="button secondary" href="/safety/">Back to Safety Help</a>
  `, error ? 400 : 200);
}

export function onRequestGet({ request }: { request: Request }): Response {
  const url = new URL(request.url);
  return renderForm({
    targetType: url.searchParams.get('type') || 'video',
    targetValue: url.searchParams.get('target') || '',
    category: url.searchParams.get('category') || 'non_consensual_content',
  });
}

export async function onRequestPost({ request, env }: { request: Request; env: Env }): Promise<Response> {
  const form = await request.formData();
  const values = Object.fromEntries([...form.entries()].map(([key, value]) => [key, String(value)]));
  const targetType = String(form.get('targetType') || '') as SafetyTargetType;
  const targetValue = targetFromValue(targetType, String(form.get('targetValue') || ''));
  if (!TARGET_TYPES.includes(targetType) || !targetValue || targetValue.length > 160 || !/^[a-zA-Z0-9:_-]+$/.test(targetValue)) {
    return renderForm(values, 'Enter a valid Pulse link or content identifier.');
  }

  const url = new URL(request.url);
  const headers = new Headers({
    Origin: request.headers.get('Origin') || url.origin,
    Referer: request.headers.get('Referer') || request.url,
    'Content-Type': 'application/json',
  });
  for (const name of ['Cookie', 'CF-Connecting-IP', 'X-Real-IP', 'X-Forwarded-For']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  const internalRequest = new Request(new URL('/api/reports/submit', request.url), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      target: { type: targetType, id: targetValue },
      category: normalizeSafetyCategory(String(form.get('category') || 'other')),
      source: 'external_form',
      details: String(form.get('details') || '').trim() || null,
      flags: {
        involvesReporter: form.get('involvesReporter') === 'yes',
        childMayBeInvolved: form.get('childMayBeInvolved') === 'yes',
        privateInformationExposed: form.get('privateInformationExposed') === 'yes',
        immediateRisk: form.get('immediateRisk') === 'yes',
      },
    }),
  });

  const result = await submitSafetyReport({ request: internalRequest, env });
  const data = (await result.json().catch(() => ({}))) as { reference?: string; error?: string };
  if (!result.ok) return renderForm(values, data.error || 'The report could not be submitted. Please try again.');

  return safetyHtml('Report received', `
    <div class="card success">
      <h1>Report received</h1>
      <p>Pulse will review the report against its safety rules. The reported account will not be told who submitted it.</p>
      <p class="hint">Reference</p>
      <p class="reference">${escapeHtml(data.reference || 'Recorded')}</p>
    </div>
    <a class="button" href="/safety/report">Submit another report</a>
    <a class="button secondary" href="/safety/">Safety Help Center</a>
  `, 201);
}
