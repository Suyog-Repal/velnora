# Investment reminders: on-device checklist

The rules, dates and timing are covered by automated tests (`npm test`, and the native tests via
`cd android && ./gradlew :velnora-sms:testDebugUnitTest`). What only a real phone can show is whether Android delivers
the alarm and the notification. Run this on a **release build** (a debug build needs Metro for its JS, but the reminder
engine itself is native and does not).

Use invented plans and small amounts. Nothing here touches the backend: plans, balances and reminders stay on the phone.

## Setup

1. Install the build, sign in (or continue as guest), and add a bank account in **Profile > Accounts & balances**.
2. Open **Investments** (Quick Access or Profile) and check the **Reminders** section. Note which warnings appear.
3. For quick tests, set a plan's reminder time 2–3 minutes ahead. With **exact timing** allowed, the check runs within
   about a minute of that time; without it, Android may delay it (often minutes, sometimes longer in Doze).

## Permissions (Android 13+ and 12+)

| # | Step | Expected |
|---|------|----------|
| P1 | Fresh install, Android 13+: open Investments with a plan | "Notifications are off" card. Its button shows the system permission dialog. |
| P2 | Refuse twice, then tap the button again | Opens Velnora's notification settings. Returning to the app clears the card once allowed. |
| P3 | Android 12+: Settings > Apps > Special access > Alarms & reminders > Velnora: off | "Reminders may arrive late" card. Its button opens that setting. Turning it on removes the card on return. |
| P4 | Battery: set Velnora to "Optimised"/"Restricted" | "Battery saver can block reminders" card; button opens the battery list. |
| P5 | Turn off only the "Investment reminders" channel in Velnora's notification settings | "Notifications are off" card appears (the channel counts). |

## Balance checks (smart mode, the default)

| # | Setup | Expected at the reminder time |
|---|-------|-------------------------------|
| S1 | ₹20 daily plan on SBI; enter SBI balance ₹10 | "SBI ··xxxx balance may be too low … Please maintain at least ₹20 in this account. Last balance: ₹10, …" |
| S2 | Same, balance ₹50 | **No notification.** Plan detail > Recent checks: "Balance enough: no alert". |
| S3 | ₹20 + ₹30 safety buffer, balance ₹40 | Alert: at least ₹50 (₹20 + ₹30 safety buffer). With ₹50: silence. |
| S4 | Two plans on SBI on the same day (₹20, buffer ₹30; ₹500, buffer ₹100), balance ₹600 | **One** alert listing both, at least ₹620 (largest buffer once). |
| S5 | Plan A at 10:00, plan B at 18:00, same account and day, low balance | One alert at 10:00 naming both; **nothing** at 18:00 (B shows "Included in an earlier alert"). |
| S6 | One plan on SBI (low), one on BOB (enough) | Alert for SBI only; amounts never combined. |
| S7 | Balance entered 3 days ago (staleness 48 h) | "Couldn't verify your SBI … balance … is from 3 days ago." Never "insufficient" or "enough". |
| S8 | No balance ever entered | "No SBI … balance is saved in Velnora." |
| S9 | S7 with "Tell me when the balance can't be verified" off | No notification. Recent checks: "Balance not verified: no alert". |
| S10 | A bank SMS that states the available balance arrives before the check (app closed) | The check uses that balance (it was handed over in the background). |

## Modes and options

| # | Setup | Expected |
|---|-------|----------|
| M1 | Reminder-only plan, any balance | "Today: ₹20 …" reminder; no balance claim. |
| M2 | Manual confirmation plan | "Check your SBI … balance", with the amount to keep. |
| M3 | "Remind me even when the balance is enough" on, balance enough | A plain reminder saying the last balance covers it. |
| M4 | "Also check the day before" on | The same check a day earlier at the same time, worded "tomorrow". |
| M5 | Tap any investment notification | Velnora opens on the Investments page (also from a cold start). |
| M6 | Lock the phone when a notification arrives | Lock screen shows only "Investment reminder" (no amounts or bank). |

## Changes, duplicates and the schedule

| # | Step | Expected |
|---|------|----------|
| C1 | Edit a plan's time to 2 minutes ahead | The check runs at the new time; "Next check" on the page updates. |
| C2 | After a check ran today, edit the plan to a later time today | No second notification today for that plan. |
| C3 | Pause the plan before its time | No notification. Resume: the next date gets one. |
| C4 | Archive or delete the plan before its time | No notification. |
| C5 | Close the app (swipe away) before the time | The notification still arrives. |
| C6 | Open and close the app repeatedly around the time | Exactly one notification. |
| C7 | Monthly plan on the 31st, phone date in a 30-day month or February | Runs on the last day of the month. |

## Reboot, clock and timezone

| # | Step | Expected |
|---|------|----------|
| R1 | Plan in 10 minutes; reboot; don't open the app | The notification arrives on time. |
| R2 | Plan at a time; phone off over that time; turn on within 6 hours | The missed check runs shortly after boot (once). |
| R3 | Same, but turned on more than 6 hours later | That check is skipped (no stale alert); the next date works. |
| R4 | Change the timezone (e.g. India to Dubai) with a plan at 08:00 | It fires at 08:00 **local Dubai time**, on the same date. |
| R5 | Change the clock manually past the reminder time (within 6 h) | The check runs once. |
| R6 | Update the app (install a newer build) | Reminders keep working without opening the app. |
| R7 | Sign out, then sign in as another account | Only the current person's plans remind. |

## What a pass does NOT mean

A notification is only a reminder. Velnora does not make the payment, and nothing is marked paid or completed because a
reminder was shown. A plan date only reads "Recorded" once you record its contribution (see below).

## Investment transactions and accounting

| # | Step | Expected |
|---|------|----------|
| T1 | Plan detail > Record a transaction: a ₹500 contribution, completed | Shows under History; "Total contributed" goes up by ₹500. Home spending does not change. |
| T2 | Plan dates: tap **Record** on a past date | Form opens with that plan date and the plan amount. Saving makes the date read "Recorded"; recording the same date again is refused. |
| T3 | Record one as **Failed**, one as **Pending** | Failed is struck through and counts nowhere; pending shows as "₹… pending", not in the total. |
| T4 | Open a bank debit in Transactions > **Record as investment**, pick the plan | Card reads "Recorded as a contribution to …". Home, Analytics, Budgets, the calendar and the monthly report no longer count it as spending; the recorded balance does not change. |
| T5 | T4, then **Remove from investments** | It counts as spending again everywhere. |
| T6 | Record a contribution by hand, then link the matching bank debit (same amount, within 3 days) | The sheet offers "Already recorded by hand?"; matching it leaves one entry, not two. |
| T7 | A bank credit > Record as investment (redemption), with and without the units' cost | Not income. Without a cost: "Realized gain/loss unknown". With it: the gain or loss. |
| T8 | A credit-card bill debit > **It's a credit-card bill payment** | Spending drops by the bill amount (purchases counted once). "Not a card bill" restores it. Signed in: the kind change syncs like any edit. |
| T9 | Try to split a payment recorded as an investment | No "Split this" card; the split is refused. |
| T10 | Sign out / sign in as another person; guest mode | Each sees only their own investment entries. |
| T11 | Profile > delete local data | Investment entries and links are removed with the rest. |

## Dashboard, insights, calendar and exports

| # | Step | Expected |
|---|------|----------|
| D1 | Open Investments with a few recorded entries | Top card: next plan with its balance line, Contributed (pending shown apart), **Current value: Not available**. Redeemed/Realized appear only once there is a redemption. |
| D2 | Tabs: Plans / Insights / Calendar, in light and dark theme | Each renders; text and bars are readable in both themes. |
| D3 | Insights: switch 1M, 3M, 6M, 1Y, All, Custom | Summary, bars and allocation change with the range; failed and pending never appear in the bars. |
| D4 | Tap a bar | The Month section below jumps to that month. |
| D5 | Month: step back and forward | Contributed, plan dates recorded "x of y", failed, pending, redemptions, realized (or "Unknown"), per-plan breakdown; "Compared with last month" only when last month had records. |
| D6 | Year: Financial vs Calendar | Titles read "FY 2026–27 (Apr–Mar)" and "2026 (calendar year)"; the months and totals follow. |
| D7 | Allocation: By plan / platform / type | Percentages add up to 100%; note says it's by amount contributed, not value. |
| D8 | Calendar: move between months, tap days | Dots: recorded (green), upcoming (blue ring), not recorded (grey), pending, failed, extra contribution (green ring). Tapping an entry opens its plan. |
| D9 | Export PDF and CSV for a custom range | Share sheet opens; the file only has entries in that range; PDF says current value "Not available". CSV opens in a spreadsheet with ₹ intact. |
| D10 | Cancel the share sheet; or make sharing fail | No error for a cancel; on a failure, "Save to device instead" saves the file to a chosen folder. |

## Hardening (sign-in, sync, edits)

| # | Step | Expected |
|---|------|----------|
| H1 | Record today's plan date as completed before its reminder time | No balance check or reminder for that date. A failed entry does not stop it. |
| H2 | Edit the amount or date of a bank payment recorded as an investment, then open Investments | The entry shows the new amount/date. Delete the payment instead: the entry created from it disappears. |
| H3 | Signed in, record an SMS payment as an investment, let it sync (it may get the server's id) | Still "Recorded as investment" and still not spending after sync and after a restart. |
| H4 | As a guest: add a plan, link a payment; then sign in and choose to keep guest data | Plans, entries and the bank accounts move to the account; the payment still isn't spending. With only plans (no transactions), the keep-data offer still appears. |
| H5 | Home with an investment payment this month | Expenses card shows "+ ₹… invested" under it; tapping opens Investments. Net and Expenses don't include it. |
| H6 | Airplane mode throughout T1–T11 and D1–D10 | Everything works; nothing waits for the network. |
| H7 | Kill the app and restart after each of the above | Same data, same totals; reminders still armed. |

## Known limits

- Without exact timing (P3), Android decides when the alarm runs; checks more than 6 hours late are dropped.
- Some phone makers (Xiaomi, Oppo, Vivo, Realme, OnePlus, Samsung with "Deep sleeping apps") stop background alarms
  until the person allows the app in their battery or auto-start settings. Velnora can only point to the setting.
- Dates are handed over for about 400 days and refreshed every time the app opens.
- If the phone's notifications are off at check time, the check is still logged ("not shown: notifications were off")
  and is not repeated later.

## Bank on each payment, estimated balances, profile

- **E1.** Add an expense, tap SBI under "Paid from", save. In Profile › Accounts & balances, SBI shows the stated balance
  minus that amount, badge "Estimated", detail "Entered by you, then 1 payment".
- **E2.** Type a new SBI balance: the badge goes back to "Current" and the amount is exactly what you typed.
- **E3.** A bank SMS that states "Avl Bal" replaces the estimate. The payment in that SMS is not subtracted a second time.
- **E4.** With one bank account added, a UPI-app notification payment with no bank shows "Which bank was this?". Picking
  the bank in the review sheet completes it and moves that account's estimate. Picking "Not a bank" also completes it.
- **E5.** Edit a transaction and change "Paid from" to another bank: both accounts' estimates move.
- **E6.** A smart plan whose estimated balance is below the amount: the alert says "Estimated balance: ₹…". It fires the
  day before and on the day (the day-before check is now on by default; Investments › Reminders can switch it off).
- **E7.** Settings › Profile › Profile photo: pick a gallery photo, crop it square. It shows on the Profile card and the
  Home header, survives an app restart, and "Remove photo" brings the initial back.
- **E8.** Settings › Profile › Name edits the name; the Profile card no longer has an "Edit" link.

Known limits: the estimate is only as good as the payments Velnora sees. A card swipe or debit with no SMS and not added
by hand is missing from it, so a stated balance (yours or an SMS "Avl Bal") is what corrects it. Payments dated before
the stated balance are treated as already included in it. The photo stays on this phone and is not synced.
