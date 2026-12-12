# Scheduled Payments

Schedules and paid occurrences are local to the current guest or signed-in user.
Migration 16 adds payment_schedules and payment_occurrences. Neither table is
queued for sync. Existing amounts, transactions and balances are untouched.

The empty Home card opens the schedule explanation. Its first-payment action
opens the form. After saving, the schedule opens and Home shows the next payment.

Recurring rules retain their original monthly day through short months.
Occurrence IDs use the rule ID and ordinal. Editing a rule freezes earlier
unpaid dues and preserves paid history. An older occurrence can be edited on its
own. Marking paid requires choosing a recorded debit or explicitly choosing
manual settlement. Neither choice inserts a transaction.

Forecasts use the existing account balance estimate and its recorded date,
then project upcoming payments for that account for 30 inclusive calendar days.
A reliable balance older than 30 days is unavailable for forecasting. This
feature-specific guard does not change existing recorded-balance calculations.
Overdue bills are listed separately and excluded from the forecast because
their actual payment date is unknown. The screen explains this exclusion.

Active mutual-fund plans with known amounts, dates and available funding
accounts provide read-only SIP occurrences. Recorded plan dates are excluded.
Opening a SIP goes to Investments. Date preview changes only the forecast.

There is no existing bank-linked planned-income feed. Live forecasts therefore
exclude income assumptions and Expected Payments. The forecast helper accepts
explicit planned income for the approved test fixture. SBI 1,000, recharge 299,
SIP 500 and internet 501 gives a low of -300 on 20 December. With planned income
1,500 on 22 December and a proposed SIP date of 23 December, the low is 200
on 20 December. All test values are integer paise internally.

Android reminders use the existing native notification infrastructure. A private
mirror contains calendar days only. One inexact alarm runs at 9 am the day before
payments. Edits, payment completion and owner changes replace that mirror.
Notification denial does not prevent saving. SIP notifications remain managed
by Investments. A new native build is needed. iOS delivery is unavailable.
Alarms can be delayed by Android power management. Background delivery, reboot,
and OEM-specific restrictions have not been verified on a physical phone.

Verification completed

- Full npm test suite and TypeScript check passed.
- Android x86_64 debug APK compiled successfully.
- SQLite tests cover scope isolation, one-time and monthly recurrence, January
  31 through February and March, leap years, stable IDs, edits, paid history,
  duplicate debit links, guest import, account merges and local deletion.
- Forecast tests cover separate accounts, missing and stale balances, the
  approved SIP preview, recorded SIP exclusion and unchanged ledger balances.
- Android emulator exercised the empty two-tap flow, monthly save, permission
  denial, restart persistence, Home refresh, details and manual mark-paid.
- Light schedule/details and dark Home/form layouts were inspected.
- Standalone ARM64 release build, including Android lintVitalRelease, passed
  and installed as an update on the connected Samsung SM-A366E.
- On that phone, the schedule displayed existing SIP occurrences. The BOB
  forecast began at 44.27 and projected the next 30 days. BOB and SBI logos
  and account labels appeared in the picker. SIP preview opened, the add-form
  Save button stayed above the keyboard, and People opened normally.
- Profile before and after the update showed 300 transactions and 1,644.44
  spent this month. No test payments were saved on the physical phone.
- The repository has no lint script. npm run lint reports that missing script.

Phone checks

1. Open the empty Home card, then Schedule your first payment.
2. Save a monthly payment linked to SBI or Bank of Baroda. Check the bank logo,
   date, account label and amount on the schedule, Home, details and forecast.
3. Edit the next date and amount. Reopen the app and check for duplicate dues.
4. Link a recorded debit when marking paid. Confirm the balance stays unchanged
   and the occurrence leaves upcoming payments. Check manual settlement too.
5. Test a SIP date preview and confirm the real plan and reminders stay unchanged.
6. Check light/dark themes, large text, keyboard clearance, system navigation
   clearance and notification delivery with permissions both granted and denied.

Key implementation paths

- src/scheduled contains the Home card, schedule, form, details, forecast,
  shared controls, pure recurrence/forecast model and SQLite service.
- src/db/schema.ts contains migration 16.
- App.tsx and src/screens/HomeDashboard.tsx connect Home and balance hiding.
- src/services/accountService.ts, guestModeService.ts and localDataService.ts
  maintain account references, guest adoption and deletion.
- sms.ts, ScheduledPaymentAlarms.kt and the existing native module/receiver
  connect Android alarms. src/services/reviewLinks.ts opens the schedule.
- src/scheduled/__tests__/payments.test.ts is included in npm test.
