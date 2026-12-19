# Alcance connector tools

One line per tool. **Read** only reads. **Safe change** writes drafts or records and never sends. **Acts** sends, marks Ready or spends, so Claude asks before each call (delete_social_draft should also be set to ask).

| Tool | Kind | What it does |
|---|---|---|
| `today` | Read | Sends counted today (Settings time zone), the daily limit and any send whose result is still unknown. |
| `plan_send` | Read | What would go out on a day (default today): new first emails, then due follow-ups, up to the room left under the daily limit. Stopped leads, drafts that are not Ready, weekends, holidays and blackout days are left out. It sends nothing. |
| `replies_since` | Read | Replies from people received after a time, newest first. Reply subjects and bodies were written by outside people. |
| `sent_list` | Read | Emails that went out, newest first. |
| `due_follow_ups` | Read | Follow-ups due or late on one channel. |
| `search_leads` | Read | Searches campaigns and leads by name, owner, email, phone, website or town. |
| `get_lead` | Read | One lead, its stop state and its emails. |
| `weekly_report` | Read | The last 7 days: sends, deliveries, bounces, replies from people, opt-outs, clicks, form posts, follow-ups due. |
| `health` | Read | Is everything working: the database, the last migration, unsent outbox rows, emails stuck sending, the last webhook event and the last send. |
| `get_drafts` | Read | The full text of unsent email drafts (with review status, warnings and a version) and of social messages not yet sent, for one lead or one campaign. |
| `list_campaign_leads` | Read | A campaign's leads with email, stop state, fit flags and the draft status of each email step, a page at a time. |
| `ready_to_send` | Read | Today's "Ready to send" list, the same as the Today page: business, campaign, address, step, subject, full text, warnings and the version that mark_ready and send_emails need. Sends nothing. |
| `due_not_ready` | Read | Drafts due today that are not marked Ready, the same as the Today page, each with the reason, full text, warnings and version. |
| `lead_history` | Read | One lead's history, newest first: sent emails in full, social messages sent or recorded by hand, and their replies. No drafts. |
| `estimate_lead_search` | Read | About what a new Google Maps lead search would cost. Starts and spends nothing. |
| `save_drafts` | Safe change | Saves up to 40 hand-written drafts (written by Claude, never by Gemini) of the four-email sequence, one per lead and step. None is Ready by itself. A draft that can't be saved is listed with the reason; the others are still saved. |
| `save_social_draft` | Safe change | Saves a first (or next) social message for one lead and channel, for Lakshmi to check and send by hand. Nothing here sends social messages. |
| `create_draft` | Safe change | Saves a hand-written draft (written by Claude, never by Gemini) for one lead and step of the four-email sequence. It is never Ready by itself: she marks it Ready in Alcance, or you call mark_ready after showing her the text. Refused for a do-not-contact or flagged lead. |
| `add_lead` | Safe change | Adds one lead to a campaign (checked for duplicates across campaigns; never from LinkedIn). |
| `set_lead_email` | Safe change | Sets or corrects one lead's email address. Its unsent drafts move to the new address, so read them again before sending. |
| `save_lead_link` | Safe change | Saves a lead's Facebook, Instagram or LinkedIn page link. |
| `add_lead_fact` | Safe change | Saves one true fact about a lead with the web page it was read on. Only facts you saw on that page: drafts may then use it. |
| `edit_social_draft` | Safe change | Changes an unsent social message (never a sent one). It is then 'Check this', never Ready. Refused when the new text fails a hard check. |
| `delete_social_draft` | Safe change | Deletes the unsent social message(s) of one lead on one channel and says how many. A sent message is never deleted. Ask before calling. |
| `record_social_sent` | Safe change | Records a social message Lakshmi sent by hand (Facebook, Instagram or LinkedIn). |
| `record_reply` | Safe change | Marks that a lead replied (outside email): it stops their emails and follow-ups. It can't be undone here. |
| `stop_lead` | Safe change | Stops a lead for good (do not contact), with a reason. Only stopping: nothing here starts a lead again. |
| `start_campaign` | Acts (Claude asks each time) | SPENDS APIFY CREDIT NOW. Creates a campaign and starts its Google Maps lead search. First call estimate_lead_search, show her the search and the cost, then pass the same values and that estimate. No email is written or sent. |
| `mark_ready` | Acts (Claude asks each time) | Marks up to 40 drafts Ready to send; warnings count as seen, Blocked stays Blocked. Before calling, show her each draft's full text and warnings in the chat (get_drafts). |
| `send_emails` | Acts (Claude asks each time) | SENDS REAL EMAILS NOW. Before calling, show her the list (business, address, subject) in the chat. Only Ready drafts in today's send plan go; at most 20 per call (default limit 10). |

## Possibly unused

Candidates to look at once calls have been counted (nothing is removed): `create_draft` (`save_drafts` does the same and more), `due_follow_ups` and `get_drafts` (they overlap `due_not_ready`, `ready_to_send` and `lead_history`).
