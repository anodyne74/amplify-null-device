# Text Consent covers every text about an Operator's own work

Status: accepted

ADR 0016 made Text Consent the Operator's yes or no to Notify Operator texts, asked as "Texts about your Routes". Payout Notices are a second kind of text, about money rather than Routes, so Text Consent now covers every text NullDevice sends an Operator about their own work, and is asked as "Texts about your Routes and payouts". One switch in their settings controls both.

- A yes given under the narrower wording does not stand for the wider one. When this shipped, every Operator went back to not yet asked and was asked once, at their next sign-in. Until they answer, they get no Route texts and no Payout Notices. Consent that is the Operator's own act (ADR 0016) has to be for what the text is about, and we would not want to explain to a regulator or AWS that a yes to Route texts was also read as a yes to texts about their pay.
- Each answer is stored with the question it was given to (`textConsentScope`), and an answer without the current one reads as not yet asked, so no row is rewritten and the earlier answer stays in the table. It is a single marker, not a history of wordings: a later rewording that changes what is covered needs a new scope value. The audit entry for a re-answer carries the earlier answer.
- At the time only one to three answers existed, so the cost was one extra tap per Operator.
- A Payout Notice never carries the amount. The sender is one-way and the text shows on a lock screen, so the amount stays behind sign-in.

## Considered Options

- **A separate consent for payouts.** Rejected: two switches to explain, and the Operator is already asked once on sign-in.
- **Keep old yeses for Route texts, ask again only for payouts.** Rejected: the consent would need to record which wording each answer was given under, so the glossary would have to explain a versioned consent to save a few Operators one tap.
- **Carry existing yeses over to payouts, changing only the wording.** Rejected: it is the "treat what's on file as consent" option ADR 0016 already refused.
