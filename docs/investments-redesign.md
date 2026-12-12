# Investments UI redesign

The work stays on ui/investments-redesign and has no migration or backend change.
No plan, contribution, schedule, funding check, notification or export calculations
were changed. Fund names retain their stored casing.

Shared presentation includes AmountText, StatusChip, the existing segmented
control and SwitchRow, BankLogo, PaymentAppLogo, PlatformLogo and PurpleGradient.
The Home hero now uses the extracted gradient with the same original stops.
New theme tokens provide chartBar, calendarGreenFill and calendarRing.

Plans uses PlanPresentation for its gradient summary and plan cards. Funding
sentences still come directly from balanceLineFor. Insufficient funding is amber.
The existing RemindersSection controls and storage are unchanged. Native reminder
health warnings remain visible when present, even though the mockup shows none.

Insights retains rangeFor, monthlySeries, allocation, analyzePeriod and the existing
exportInvestments function. ContributionBars renders all twelve year slots.
AllocationChart reuses the existing selection toggle and reduced-motion-aware
layout animation. Existing pending, failed, cancelled, redemption and realised
details remain visible when applicable.

Calendar uses calendarMonth data without new queries. displayModel maps its
existing statuses into the requested visual priority, with partial recording
shown separately. Extras remain attached to their original plan and date. The
selected date is remembered per month. Upcoming expands after three rows.

Add plan and plan detail keep their forms, validation, history, confirmations,
funding-account actions and contribution flows. Only trivial shared styling
changes were applied, including sentence-case form labels, purple date controls
and the quiet Delete plan action. Their full layouts were left unchanged.

Logo assets

- PhonePe reuses assets/payment-apps/phonepe.png.
- Google Pay reuses assets/payment-apps/google-pay.png when an Other platform
  is explicitly named Google Pay.
- Groww uses assets/platforms/groww.png, groww@2x.png and groww@3x.png. Download
  was explicitly authorized by the user. Source is its official Google Play
  listing, recorded in assets/platforms/README.md.
- The current platform registry has PhonePe, Groww and Other. No named platform
  in that registry is missing an asset. Other custom names use initials.
  For future assets use assets/platforms/<platform-name>.png, square at least
  192px plus @2x and @3x. No additional platform logos were invented or fetched.

Mockup decisions and limitations

- The mockup's Upcoming example shows three rows. The written requirement says
  five. The implementation previews three, following the instruction that the
  image takes precedence, then offers Show all.
- Existing contributions are bucketed monthly for every range. That behavior
  stays unchanged.
- The Analytics custom-range editor is inline in AnalyticsView, rather than a
  shared component. Investments keeps its existing date fields and date picker,
  restyled to purple and sentence case.
- The not-recorded banner opens the first existing plan with unrecorded dates.
- Current value remains unavailable. No valuation or return data was added.
- Plan cards allow the full stored name to wrap rather than cutting off unusually
  long names after two lines.
- Body and action colours reuse existing contrast-checked tokens.
- The repository has no npm lint script. Android lintVitalRelease is available
  through the release build.

Verification

Full npm tests and TypeScript checks passed during implementation. The new
display test covers calendar priority, funding-tone mapping, frequency units,
relative next dates, chart headroom/minimum height, twelve calendar/financial
year slots, comparison signs, one-decimal percentages, platform resolution and
theme contrast. The original investment analytics, schedule, funding, transaction
and export service files have no diff.

An invented fixture retains 3,100 contributed, 11 recorded and allocation shares
of 96.8% and 3.2%. These are fixture checks, not a reading of the user's live
database. A complete live before/after numerical comparison has not been
performed. Existing investment tests also cover totals and exports.

The isolated emulator rendered the dark Plans, Insights, financial-year and
Calendar screens. Its fixture showed the 3,100 all-time hero, 380 upcoming,
11 entries, plan amounts 500 and 20, balances 149.27 and 44.27, and the
510 funding requirement including a 10 buffer. December showed 100 from
five contributions. The year showed 3,100 from 11 entries and 10 of 11 plan
dates recorded. The rolling six-month range was 2,600 because the invented
June contribution preceded 13 June. These values follow existing logic.

Light-theme and largest-font visual checks remain incomplete because the
temporary emulator was unreliable during the theme restart. No physical phone
was connected for this redesign. Android release lint checks passed, but the
full release build was interrupted during R8 optimization. No final redesigned
phone APK was verified. Temporary loading traces were removed and the emulator
was closed after testing.

Changed files

- tokens.ts and package.json
- src/screens/HomeDashboard.tsx
- src/ui/PlatformLogo.tsx and src/ui/PurpleGradient.tsx
- src/investments/InvestmentsPage.tsx and PlanPresentation.tsx
- src/investments/InsightsView.tsx, ContributionBars.tsx and AllocationChart.tsx
- src/investments/InvestCalendar.tsx and CalendarCell.tsx
- src/investments/RemindersSection.tsx, display.tsx and displayModel.ts
- src/investments/__tests__/display.test.ts
- assets/platforms/groww.png, groww@2x.png, groww@3x.png and README.md
- docs/investments-redesign.md

Phone checklist

1. Check Plans in both themes, the full fund names, hero pills, bank and platform
   logos, green/amber funding strips, Add plan and existing reminder switches.
2. Check Insights range chips and custom dates, every chart slot including the
   final financial-year months, selection and Month sync, allocation selection,
   comparison minus signs, valuation explanation and not-recorded banner.
3. Export PDF and CSV. Check spinner, shared file, cancellation and error behavior.
4. Check Calendar recorded/partial/upcoming/missing/pending/failed/extra states,
   month navigation, selected-day rows, plan links and Show all / Show less.
5. Check large system text, light/dark mode, no clipped amounts or fund names,
   close behavior, saved tab choice and scroll positions.
