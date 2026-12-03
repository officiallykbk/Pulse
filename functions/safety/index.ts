import { safetyHtml } from './_html';

export function onRequestGet(): Response {
  return safetyHtml('Help Center', `
    <h1>Safety Help Center</h1>
    <p>Report harmful Pulse content, understand what happens next, and find controls that can reduce unwanted contact or visibility.</p>

    <div class="card">
      <h2>Report a safety concern</h2>
      <p>You do not need a Pulse account. The reported account will not be told who submitted the report.</p>
      <a class="button" href="/safety/report">Open the safety report form</a>
    </div>

    <h2>What you can report</h2>
    <ul>
      <li>Non-consensual content</li>
      <li>Child safety concerns</li>
      <li>Harassment, threats, hate, or abuse</li>
      <li>Privacy violations or exposed personal information</li>
      <li>Self-harm concerns, violence, scams, spam, or copyright</li>
    </ul>

    <h2>What happens after a report</h2>
    <p>Pulse provides a reference number and places the report in a risk-prioritized human-review queue. A report does not automatically prove a violation. Temporary limits may be applied in urgent cases while review continues.</p>

    <h2>Privacy and outcomes</h2>
    <p>Reporter identity is not shared with the reported account. To protect everyone’s privacy, Pulse may confirm that a review is complete without revealing specific action taken against another account.</p>

    <div class="card links">
      <a href="/?screen=safety">View in-app report receipts</a>
      <a href="/?screen=privacy">Privacy Policy</a>
      <a href="mailto:safety@pulse.video">Contact safety@pulse.video when the form is inaccessible</a>
    </div>
  `);
}
