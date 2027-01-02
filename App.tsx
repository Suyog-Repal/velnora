import { Segmented } from './src/ui/common';
import { RecordCategoryPicker } from './src/ui/RecordCategoryPicker';
import { PillButton, RoundShortcut, SectionLabel } from './src/ui/display';
import { loadClassifications, type Classification } from './src/ui/transactionPresentation';
import { toTitleCase } from './src/utils/format';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { AccessibilityInfo, ActivityIndicator, Alert, Animated, AppState, Image, Keyboard, KeyboardAvoidingView, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { clearSession, flushPendingSession, loadSession, loadSessionDetailed, login, logout, refreshSessionShared as refreshSession, register, requestPasswordReset, saveSession, type Session } from './auth';
import { createGoogleAuthApi, googleAuthFailure, type GoogleAuthStep } from './src/services/googleAuthApi';
import { chooseGoogleAccount, clearGoogleSignIn, googleSignInEnabled } from './src/services/googleSignIn';
import { restoreSession } from './src/services/sessionRestore';
import { refreshFailureKind } from './src/services/sessionRefresh';
import { NOTICE_SESSION_ENDED, launchNotice, launchNoticeText, setSignedInMarker, wasSignedIn } from './src/services/sessionNotices';
import type { LoadStatus } from './src/services/sessionPersistence';
import { SignInCheckNotice } from './src/ui/SignInCheckNotice';
import NetInfo from '@react-native-community/netinfo';
import { diag, diagnostics } from './src/services/diagnostics';
import { getGuestDataSummary, importGuestData, isGuestModeChosen, setGuestModeChosen } from './src/services/guestModeService';
import { countGuestSplitData, createSplitExpense, listContacts } from './src/services/splitService';
import { payeeDisplayKey } from './src/services/peopleService';
import { emptyDraft, evaluateDraft, parseMoneyToPaise, setGroup } from './src/services/splitDraft';
import { knownPayees, matchPayees } from './src/services/payeeIdentity';
import { PersonChip, SplitSection, useSplitDraft } from './src/screens/SplitEditor';
import { SplitDuesCard, useSplitDues } from './src/screens/SplitDues';
import { YoullPayCard, usePayables } from './src/screens/YoullPayCard';
import { hapticSuccess } from './src/ui/haptics';
import { addSmsStagedListener, configureSupportedSenderPatterns, getNativeCheckIn, getNativeReviewNotifier } from './sms';
import { confirmCheckInToday, setCheckInPort, syncCheckInSchedule } from './src/services/dailyCheckIn';
import { drainNativeReviewActions } from './src/services/reviewActionDrain.native';
import { REVIEW_SETTLE_MS, cancelReviewNotification, clearReviewNotifications, runReviewPass, setReviewNotifierPort } from './src/services/reviewNotifications';
import { createReviewLinkRouter, resolveReviewTarget, type ReviewLink } from './src/services/reviewLinks';
import { clearSmsOwner, drainNativeStagedSms, logCaptureEvent, recordSmsOwner } from './src/services/smsStagingService';
import { LocalDataSection } from './src/components/LocalDataSection';
import { SmsStagingStatusSection } from './src/components/SmsStagingStatusSection';
import { DEFAULT_SMS_RULE, parseSmsTransaction } from './transactionParser';
import { type } from './typography';
import { applyScheme, elevation, isDarkScheme, radius, tint, palette, useCurrency, useResolvedScheme, useThemeMode, type ThemeMode } from './theme';
import { ProfileView, profileStats } from './src/screens/ProfileView';
import { PeopleView } from './src/screens/PeopleView';
import { FloatingNav, floatingControls, floatingFabOffset } from './src/components/FloatingNav';
import { findOpenForPerson, outstandingPaise, recordPayment } from './src/services/expectedPaymentService';
import { PrivacyPage, SettingsPage } from './src/screens/SettingsPages';
import { CURRENCIES } from './src/ui/currency';
import { ArrowDownLeft, ArrowUpRight, Bell, CalendarDays, ChevronRight, CirclePlus, Eye, EyeOff, Images, LockKeyhole, LogOut, PiggyBank, Plus, Search, Settings, Sliders, Target, UserRound, WalletCards, X } from './icons';
import { Mail } from 'lucide-react-native';
import {
  initTransactionService,
  getTransactions,
  getGuestTransactions,
  getCategories,
  addTransaction as recordAddTransaction,
  addSmsTransaction as recordAddSmsTransaction,
  syncPendingTransactions,
} from './src/services/transactionService';
import type { Direction, TransactionEntity } from './src/db/types';
import { getServiceDb, onSyncResult, setPostSyncHook } from './src/services/transactionService';
import { listCategories, type CategoryView } from './src/services/categoryService';
import { uploadPendingReceipts } from './src/services/receiptService';
import { expoReceiptFs, expoReceiptUploader } from './src/services/receiptFiles';
import { commitAttachmentChanges, syncDeletedAttachments, uploadPendingAttachments } from './src/services/attachmentService';
import { expoAttachmentApi, expoAttachmentFs } from './src/services/attachmentFiles';
import { AttachmentSection, EMPTY_DRAFT, draftChanges, type AttachmentDraft } from './src/components/AttachmentSection';
import { AccountPicker, type AccountChoice } from './src/ui/AccountPicker';
import { retryFailedOperation, setSyncSessionRefresher, startSyncEngine, stopSyncEngine, triggerSync } from './src/services/syncEngine';
import { createSessionRefresher } from './src/services/sessionRefresh';
import { API_URL } from './auth';
import { Chip, Input, Sheet, TypeToggle, currencySymbol, readableOn, themeColors, useOnline } from './src/ui/common';
import { KeepAlive, notifyNearEnd, useKeyboardHeight, useStableCallback } from './src/ui/perf';
import { MOTION, useReduceMotion } from './src/ui/motion';
import { HomeHeader, MonthlySummary, QuickAccessSection, RecordedBalanceCard, SyncStatus, NeedsReviewBanner, useAccountsTotal } from './src/screens/HomeDashboard';
import type { QuickAccessId } from './src/services/quickAccess';
import { EMPTY_CASH_FLOW, EMPTY_LEDGER_HEALTH, getCashFlowSummary, getLedgerHealth, type CashFlowSummary, type LedgerHealth } from './src/services/cashFlowService';
import { Splash } from './src/ui/Splash';
import { WelcomeScreen } from './src/screens/WelcomeScreen';
import { WelcomeName } from './src/screens/WelcomeName';
import { NameSheet } from './src/components/NameSheet';
import { getProfilePhoto } from './src/services/profilePhoto';
import { getDisplayName, initialOf, markNamePrompted, resolveDisplayName, setDisplayName, shouldPromptForName } from './src/services/profileService';
import { appLock, appLockPrompt } from './src/services/appLock';
import { AppLockGate } from './src/screens/AppLockGate';
import { AppLockSetup } from './src/components/AppLockSetup';
import { VelnoraLogo } from './src/ui/VelnoraLogo';
import { PermissionSetup } from './src/components/PermissionSetup';
import { QuickAddSheet } from './src/screens/QuickAddSheet';
import { CompleteTransactionSheet, ReviewSheet, StatementImportSheet } from './src/screens/LedgerSheets';
import { AccountsSheet } from './src/screens/AccountsSheet';
import { ScheduledPayments, refreshPaymentAlarms } from './src/scheduled/ScheduledPayments';
import { InvestmentsPage } from './src/investments/InvestmentsPage';
import { requestInvestmentAlarmSync } from './src/investments/alarmMirror';
import { linkedTransactionIds, onInvestmentTxnsChanged } from './src/investments/txnService';
import { countGuestInvestmentData } from './src/investments/guestClaim';
import { DateField } from './src/ui/CalendarDatePicker';
import { TimeField } from './src/ui/TimePicker';
import { ToastHost, notices, showToast } from './src/ui/Toast';
import { localHm, localYmd } from './src/services/dateUtils';
import { parseLocalDateTime } from './src/services/transactionDetails';
import { SpendingOverview } from './src/screens/SpendingOverview';
import { formatAmount, formatMinor, setActiveCurrency } from './src/ui/currency';
import { TransactionsView } from './src/screens/TransactionsView';
import { TransactionEntityRow } from './src/components/TransactionRow';
import { TransactionSheet } from './src/screens/TransactionSheet';
import { GalleryPage } from './src/screens/GalleryPage';
import { AnalyticsView } from './src/screens/AnalyticsView';
import { BudgetsView } from './src/screens/BudgetsView';
import { CategoryManager, MerchantNamesManager } from './src/screens/ManageSheets';

type Tab = 'home' | 'transactions' | 'analytics' | 'budgets' | 'people' | 'profile';
/** Inlined at build time; absent in normal builds, so the timing code is dead code there. */
const PERF_LOG = process.env.EXPO_PUBLIC_PERF_LOG === '1';
type Transaction = TransactionEntity & { date: string; referenceId?: string; investment_linked?: boolean };
type Contact = { name: string; received: number; paid: number; count: number };

const DEFAULT_CATEGORIES = ['Food & Dining', 'Groceries', 'Transportation', 'Bills & Utilities', 'Other Expenses'];
const DEFAULT_INCOME_CATEGORIES = ['Salary', 'Other Income'];
const smsRules = [DEFAULT_SMS_RULE];
const TAB_ORDER: Tab[] = ['home', 'transactions', 'analytics', 'budgets', 'people', 'profile'];

function toUiTransaction(entity: TransactionEntity): Transaction {
  return {
    ...entity,
    date: entity.transaction_date,
    referenceId: entity.reference_id ?? undefined,
  };
}

function money(value: number) { return formatAmount(value); }


/** Tags a refresh with what started it, for the diagnostics log (the shared refresh may coalesce several into one request). */
const refreshFrom = (source: 'launch' | 'sync401' | 'offlineRetry') => (s: Session): Promise<Session> => { diag('refresh_start', { source }); return refreshSession(s); };

export default function App() {
  // The SMS permission explanation waits until the splash has finished so the two never overlap.
  const [splashDone, setSplashDone] = useState(false);
  // True once the local database and the stored-session read are done (never waits for the network).
  const [appReady, setAppReady] = useState(false);
  const [lockState, setLockState] = useState<'checking' | 'locked' | 'unlocked' | 'error'>('checking');
  const [lockEnabled, setLockEnabled] = useState(false);
  const [lockBusy, setLockBusy] = useState(false);
  const [lockToggleBusy, setLockToggleBusy] = useState(false);
  const [lockError, setLockError] = useState('');
  const [lockPromptReady, setLockPromptReady] = useState(false);
  const [lockPromptPending, setLockPromptPending] = useState(false);
  const [mainAccess, setMainAccess] = useState(false);
  const authenticating = useRef(false);
  const launchPromptPending = useRef(false);

  useEffect(() => {
    void appLockPrompt.pending().then(setLockPromptPending).catch(() => undefined).finally(() => setLockPromptReady(true));
  }, []);
  const onboardingCompleted = useCallback(() => {
    if (lockEnabled) return;
    void appLockPrompt.start().then((started) => { if (started) setLockPromptPending(true); }).catch(() => undefined);
  }, [lockEnabled]);
  const finishLockPrompt = useCallback(() => {
    setLockPromptPending(false);
    void appLockPrompt.finish().catch(() => undefined);
  }, []);
  useEffect(() => {
    if (lockEnabled && lockPromptPending) finishLockPrompt();
  }, [lockEnabled, lockPromptPending, finishLockPrompt]);

  const checkLock = useCallback(async () => {
    setLockState('checking'); setLockError('');
    setMainAccess(false);
    try {
      const enabled = await appLock.enabled();
      setLockEnabled(enabled);
      launchPromptPending.current = enabled;
      setLockState(enabled ? 'locked' : 'unlocked');
    } catch {
      setLockError('Could not check your app lock. Try again.');
      setLockState('error');
    }
  }, []);
  useEffect(() => { void checkLock(); }, [checkLock]);
  useEffect(() => {
    if (lockState === 'locked' || lockState === 'error') void SplashScreen.hideAsync().catch(() => undefined);
  }, [lockState]);

  const unlock = useCallback(async () => {
    if (authenticating.current) return;
    authenticating.current = true;
    launchPromptPending.current = false;
    setLockBusy(true); setLockError('');
    try {
      if (await appLock.unlock()) setLockState('unlocked');
      else setLockError('Your phone did not unlock Velnora. Tap Unlock to try again.');
    } catch {
      setLockError('Could not verify your phone’s screen lock. Tap Unlock to try again.');
    } finally {
      authenticating.current = false;
      setLockBusy(false);
    }
  }, []);

  const changeLock = useCallback(async (enabled: boolean) => {
    if (authenticating.current) return 'cancelled' as const;
    authenticating.current = true;
    setLockToggleBusy(true);
    try {
      const result = await appLock.change(enabled);
      if (result === 'not_configured') Alert.alert('Set up a phone screen lock', 'Add a PIN, pattern, password, or biometric unlock in your phone settings first.');
      if (result === 'changed') setLockEnabled(enabled);
      return result;
    } catch {
      Alert.alert('Could not change app lock', 'Please try again. Your current setting was kept.');
      return 'error' as const;
    } finally {
      authenticating.current = false;
      setLockToggleBusy(false);
    }
  }, []);

  useEffect(() => {
    if (lockState !== 'locked' || !launchPromptPending.current) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const queueUnlock = () => {
      if (!launchPromptPending.current || timer) return;
      timer = setTimeout(() => { timer = null; if (launchPromptPending.current) void unlock(); }, 300);
    };
    if (AppState.currentState === 'active') queueUnlock();
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') queueUnlock(); });
    return () => { sub.remove(); if (timer) clearTimeout(timer); };
  }, [lockState, unlock]);
  // SafeAreaProvider: required by useSafeAreaInsets (tab bar / FAB sit above the system navigation bar, edge-to-edge).
  return <SafeAreaProvider><View style={{ flex: 1 }}>
    {lockState === 'unlocked' ? <><AppInner onReady={() => setAppReady(true)} settled={splashDone} lockEnabled={lockEnabled} lockBusy={lockToggleBusy} onLockChange={changeLock} onOnboardingComplete={onboardingCompleted} onMainAccessChange={setMainAccess} />
      {!splashDone && <Splash ready={appReady} onFinish={() => setSplashDone(true)} />}
      <PermissionSetup enabled={splashDone && lockPromptReady && !lockPromptPending} />
      <AppLockSetup visible={splashDone && lockPromptReady && lockPromptPending && mainAccess && !lockEnabled} busy={lockToggleBusy}
        onEnable={() => { void changeLock(true).then((result) => { if (result === 'changed') finishLockPrompt(); }); }}
        onNotNow={finishLockPrompt} /></> :
      <AppLockGate checking={lockState === 'checking'} readError={lockState === 'error'} busy={lockBusy} error={lockError} onUnlock={() => void unlock()} onRetry={() => void checkLock()} />}
  </View></SafeAreaProvider>;
}

const googleAuth = createGoogleAuthApi({ baseUrl: API_URL });
type GooglePending =
  | { kind: 'registration'; email: string; idToken: string }
  | { kind: 'link'; email: string; proof: string; expiresAt: number };

function AppInner({ onReady, settled, lockEnabled, lockBusy, onLockChange, onOnboardingComplete, onMainAccessChange }: { onReady: () => void; settled: boolean; lockEnabled: boolean; lockBusy: boolean; onLockChange: (enabled: boolean) => void; onOnboardingComplete: () => void; onMainAccessChange: (allowed: boolean) => void }) {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authScreen, setAuthScreen] = useState<'welcome' | 'signup' | 'signin' | 'forgot' | 'guestName'>('welcome');
  const [authBusy, setAuthBusy] = useState(false);
  const authInFlight = useRef(false);
  const googleRetryAt = useRef(0);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleError, setGoogleError] = useState('');
  const [googlePending, setGooglePending] = useState<GooglePending | null>(null);
  const [googleName, setGoogleName] = useState('');
  const [googleTerms, setGoogleTerms] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [categoriesList, setCategoriesList] = useState<string[]>(DEFAULT_CATEGORIES);
  const [tab, setTab] = useState<Tab>('home');
  const [showForm, setShowForm] = useState(false);
  const [direction, setDirection] = useState<Direction>('expense');
  const [amount, setAmount] = useState('');
  const [counterparty, setCounterparty] = useState('');
  const [savedFriendNames, setSavedFriendNames] = useState<string[]>([]);
  const [searchingCounterparty, setSearchingCounterparty] = useState(false);
  const [txAccount, setTxAccount] = useState<AccountChoice | null>(null);
  const [category, setCategory] = useState(DEFAULT_CATEGORIES[0]);
  const [formError, setFormError] = useState('');
  const [attachDraft, setAttachDraft] = useState<AttachmentDraft>(EMPTY_DRAFT);
  // Set only by a reviewed "Fill in from receipt": the receipt's reference id and the note typed in its review.
  const [receiptRef, setReceiptRef] = useState<string | null>(null);
  const [receiptNote, setReceiptNote] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false); // blocks a second tap before the `saving` state re-renders
  const [classifications, setClassifications] = useState<Map<string, Classification>>(new Map());
  const [cashFlow, setCashFlow] = useState<CashFlowSummary>(EMPTY_CASH_FLOW);
  const [ledgerHealth, setLedgerHealth] = useState<LedgerHealth>(EMPTY_LEDGER_HEALTH);
  const [showReview, setShowReview] = useState(false);
  const [reviewTxId, setReviewTxId] = useState<string | null>(null);
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [showAccounts, setShowAccounts] = useState(false);
  const [scheduleRequest, setScheduleRequest] = useState(0);
  const [showInvestments, setShowInvestments] = useState(false);
  const [showGallery, setShowGallery] = useState(false);
  const [showImport, setShowImport] = useState<'csv' | 'pdf' | null>(null);
  const sessionRefresher = useRef<((stale: Session) => Promise<Session | null>) | null>(null);
  const [smsStatusTick, setSmsStatusTick] = useState(0);
  const [guestMode, setGuestMode] = useState(false);
  // Name set on this device (local SQLite, never sent to the server). The one-time prompt is for existing guests without a name.
  const [localName, setLocalName] = useState<string | null>(null);
  const [namePromptDue, setNamePromptDue] = useState(false);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const shownName = resolveDisplayName(localName, session?.user.full_name);
  const [showAuth, setShowAuth] = useState(false);
  const [dbReady, setDbReady] = useState(false);
  useEffect(() => { if (dbReady) void getProfilePhoto(getServiceDb()).then(setPhotoUri).catch(() => undefined); }, [dbReady]);
  useEffect(() => { if (authReady && dbReady) onReady(); }, [authReady, dbReady]); // eslint-disable-line react-hooks/exhaustive-deps
  // Sync, SMS parsing and network calls wait until the first frame is on screen (the splash has finished); launch never waits for them.
  const settledResolve = useRef<() => void>(() => undefined);
  const settledGate = useRef(new Promise<void>((resolve) => { settledResolve.current = resolve; })).current;
  useEffect(() => { if (settled) settledResolve.current(); }, [settled]);
  const [sessionStale, setSessionStale] = useState(false);
  // The server refused to check the sign-in (400 / 403 / 422) without calling it invalid: the session is kept and this notice is shown.
  const [verifyProblem, setVerifyProblem] = useState(false);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [importPrompt, setImportPrompt] = useState<{ count: number } | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [importNotice, setImportNotice] = useState('');
  const [catViews, setCatViews] = useState<CategoryView[]>([]);
  const [txLoading, setTxLoading] = useState(true);
  const [openTx, setOpenTxState] = useState<TransactionEntity | null>(null);
  const [openTxMode, setOpenTxMode] = useState<'view' | 'edit'>('view');
  /** Tapping a saved transaction opens read-only Details; the pencil inside switches to Edit. */
  // Stable identity: list rows are memoised and receive this as onOpen (a new function each render would redraw every row).
  const setOpenTx = useCallback((t: TransactionEntity | null) => { setOpenTxMode('view'); setOpenTxState(t); }, []);
  const [showCats, setShowCats] = useState(false);
  const [showAliases, setShowAliases] = useState(false);
  const [drillRange, setDrillRange] = useState<{ from: string; to: string } | null>(null);
  const [analyticsPeriod, setAnalyticsPeriod] = useState<'this' | 'prev'>('this');
  const [drillCategory, setDrillCategory] = useState<string | null>(null);
  const [dataTick, setDataTick] = useState(0);
  const [investLinked, setInvestLinked] = useState<Set<string>>(() => new Set());
  const [editProfileName, setEditProfileName] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const online = useOnline();
  const scope = session?.user.id ?? null;
  useEffect(() => { setShowGallery(false); }, [scope]); // never reopens by itself for another account
  const split = useSplitDraft(scope, showForm);
  useEffect(() => {
    if (!showForm) return;
    let live = true;
    setSavedFriendNames([]);
    try {
      void listContacts(getServiceDb(), scope).then((friends) => {
        if (live) setSavedFriendNames(friends.map((friend) => friend.name));
      }).catch(() => undefined);
    } catch { /* The field still accepts names if local contacts are unavailable. */ }
    return () => { live = false; };
  }, [showForm, scope]);
  const counterpartySuggestions = useMemo(() => {
    const names = new Map<string, { name: string; linked?: string[] }>();
    const recent = knownPayees([...transactions].sort((a, b) => b.date.localeCompare(a.date)));
    for (const payee of [...savedFriendNames.map((name) => ({ name })), ...recent]) {
      const key = payeeDisplayKey(payee.name);
      if (key) names.set(key, { ...payee, ...names.get(key) });
    }
    return [...names.values()];
  }, [savedFriendNames, transactions]);
  const counterpartyKey = payeeDisplayKey(counterparty);
  const counterpartyNames = counterpartySuggestions.map((payee) => payee.name);
  const selectedCounterparty = counterpartyNames.find((name) => payeeDisplayKey(name) === counterpartyKey);
  const matchingCounterparties = (searchingCounterparty
    ? matchPayees(counterparty, counterpartySuggestions)
    : selectedCounterparty ? [selectedCounterparty, ...counterpartyNames.filter((name) => name !== selectedCounterparty)] : counterpartyNames
  ).slice(0, 12);
  // Date/time for a new transaction. Until the person picks one, the transaction is stamped with the moment of saving.
  const [txDate, setTxDate] = useState(localYmd());
  const [txTime, setTxTime] = useState(localHm());
  const [dateTouched, setDateTouched] = useState(false);
  const [timeTouched, setTimeTouched] = useState(false);
  const [categoryTouched, setCategoryTouched] = useState(false);
  // "Synced" / "saved offline" notices come from real sync outcomes only. Any cycle that changed data (including the
  // engine's own reconnect / retry cycles) also refreshes the screen, so "waiting to sync" reflects the database.
  const reloadRef = useRef<() => Promise<void>>(async () => undefined);
  useEffect(() => onSyncResult((summary) => {
    notices.syncResult(summary);
    if (summary.pushed > 0 || summary.pulled > 0) void reloadRef.current().catch(() => undefined);
  }), []);

  // Screen transition: content fades in with a short slide from the direction of travel (no pop, no resize). A tap during a
  // running transition restarts it cleanly. With the system's reduce-motion setting on, the new tab simply appears.
  const reduceMotion = useReduceMotion();
  const enter = useRef(new Animated.Value(1)).current;
  const slideDir = useRef(1);
  // Where a Home shortcut lands inside an existing screen. Cleared by ordinary tab navigation.
  const [txPreset, setTxPreset] = useState<'all' | 'income' | 'expense'>('all');
  // Transactions title row: its date and search buttons are drawn here and handed to the screen as requests.
  const [txDateRequest, setTxDateRequest] = useState(0);
  const [txSearchRequest, setTxSearchRequest] = useState<{ n: number; open?: boolean }>({ n: 0 });
  const [txHeader, setTxHeader] = useState({ dateActive: false, searchOpen: false });
  const retrySync = useStableCallback(async (tx: TransactionEntity) => {
    if (!session?.user?.id || tx.user_id !== session.user.id) return;
    try {
      const requeued = await retryFailedOperation(tx.id, session.user.id);
      if (!requeued) {
        showToast('Could not find the upload for this transaction.', 'warning', 'row-retry');
        return;
      }
      const result = await syncPendingTransactions(session);
      if (result.errors.length) {
        showToast('Some changes still could not sync.', 'warning', 'row-retry');
      }
    } catch {
      showToast('Could not sync right now. Try again.', 'warning', 'row-retry');
    } finally {
      void reloadData().catch(() => undefined);
    }
  });
  const [analyticsPreset, setAnalyticsPreset] = useState<'spending' | 'report'>('spending');
  const [peoplePreset, setPeoplePreset] = useState<'people' | 'expected'>('people');
  // Home's "You'll pay" card: Expected filtered to what you will pay, optionally with one item open. `nonce` makes each tap count.
  const [payTarget, setPayTarget] = useState<{ nonce: number; itemId?: string } | null>(null);
  const navTo = useStableCallback((next: Tab) => { setTxPreset('all'); setDrillCategory(null); setDrillRange(null); setAnalyticsPreset('spending'); setAnalyticsPeriod('this'); setPeoplePreset('people'); setPayTarget(null); changeTab(next); });
  // Each tab keeps its own scroll position; tabs stay mounted after their first visit (see KeepAlive), so switching back
  // is instant. Visiting a tab for the first time mounts it; the remaining main tabs are pre-mounted once the app is idle.
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const contentRef = useRef<ComponentRef<typeof View>>(null);
  const scrollY = useRef<Partial<Record<Tab, number>>>({});
  const [visited, setVisited] = useState<ReadonlySet<Tab>>(() => new Set<Tab>(['home']));
  // Diagnostics only (builds made with EXPO_PUBLIC_PERF_LOG=1): time from a tab tap to the second painted frame.
  const perfT0 = useRef(0);
  useEffect(() => { if (!PERF_LOG || !perfT0.current) return; const t0 = perfT0.current; requestAnimationFrame(() => requestAnimationFrame(() => console.log(`[perf] tab ${tab} ${Date.now() - t0}ms`))); }, [tab]);
  const changeTab = (next: Tab) => {
    if (next === tab) return;
    if (PERF_LOG) perfT0.current = Date.now();
    slideDir.current = TAB_ORDER.indexOf(next) >= TAB_ORDER.indexOf(tab) ? 1 : -1;
    if (next !== 'transactions') { setDrillCategory(null); setDrillRange(null); }
    if (!visited.has(next)) setVisited((v) => new Set(v).add(next));
    setTab(next);
    // Restore where this tab was (top on its first visit) in the same frame, so no blank, out-of-range offset is shown.
    requestAnimationFrame(() => scrollRef.current?.scrollTo({ y: scrollY.current[next] ?? 0, animated: false }));
    enter.stopAnimation();
    if (reduceMotion) { enter.setValue(1); return; }
    // Content is visible immediately (opacity never starts at 0); only a short, small slide signals the change.
    enter.setValue(0);
    Animated.timing(enter, { toValue: 1, duration: TAB_ENTER.ms, easing: MOTION.easeOut, useNativeDriver: true }).start();
  };
  const [mode, setMode, themeReady, hasStoredMode] = useThemeMode();
  const [currency, setCurrency] = useCurrency(setActiveCurrency);
  const scheme = useResolvedScheme(mode);
  const welcomeDark = useResolvedScheme(hasStoredMode ? mode : 'system') === 'dark';
  // The accent colour is baked into StyleSheet objects: rebuild them whenever the accent changes (before children render).
  if (stylesScheme !== scheme) { applyScheme(scheme === 'dark'); styles = buildStyles(); stylesScheme = scheme; }

  const dark = scheme === 'dark';
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  useEffect(() => {
    if (!keyboard) return;
    // Bring the focused field (e.g. a search box) into view above the keyboard.
    const t = setTimeout(() => {
      const focused = TextInput.State.currentlyFocusedInput?.() as unknown as { measureLayout?: (rel: unknown, ok: (x: number, y: number) => void, fail?: () => void) => void } | null;
      if (!focused?.measureLayout || !contentRef.current) return;
      try { focused.measureLayout(contentRef.current, (_x, y) => scrollRef.current?.scrollTo({ y: Math.max(0, y - 96), animated: true }), () => undefined); } catch { /* best effort */ }
    }, 60);
    return () => clearTimeout(t);
  }, [keyboard]);
  const narrow = useWindowDimensions().width < 360; // small phones: tighter gutters so amounts keep room
  const colors = useMemo(() => themeColors(dark), [dark]); // stable object: memoised rows rely on it
  const contacts = useMemo(() => {
    const map = new Map<string, Contact>();
    transactions.forEach((item) => { const current = map.get(item.counterparty) ?? { name: item.counterparty, received: 0, paid: 0, count: 0 }; current.count += 1; if (item.direction === 'income') current.received += item.amount; else current.paid += item.amount; map.set(item.counterparty, current); });
    return [...map.values()].sort((a, b) => b.count - a.count);
  }, [transactions]);

  // After each sync, upload receipts whose transactions the server now has, then sync the resulting reference.
  useEffect(() => {
    setPostSyncHook(async (s) => {
      const db = getServiceDb();
      const r = await uploadPendingReceipts(db, expoReceiptFs, expoReceiptUploader(API_URL), s);
      // Attachments ride on the same engine: after every cycle, upload what the server can now accept and send deletions.
      // Their failures are isolated: they never change a transaction's sync state.
      const api = expoAttachmentApi(API_URL);
      await uploadPendingAttachments(db, expoAttachmentFs, api, s, (stale) => sessionRefresher.current?.(stale) ?? Promise.resolve(null)).catch(() => undefined);
      await syncDeletedAttachments(db, api, s).catch(() => undefined);
      if (r.uploaded > 0) await triggerSync(s);
    });
    return () => setPostSyncHook(null);
  }, []);

  // The server definitively rejected the refresh token: this is "sign in again", never a silent switch to guest mode. The persisted
  // guest choice is cleared too, otherwise an earlier "continue without an account" would turn this into guest mode on its own.
  const endSessionToSignIn = () => {
    setAuthNotice(NOTICE_SESSION_ENDED); diag('notice_shown', { notice: 'session_ended' });
    void setGuestModeChosen(false).catch(() => undefined);
    setGuestMode(false); setAuthScreen('signin'); setShowAuth(true);
  };

  // A sync rejected with 401 (15-minute access token expired) refreshes the session once, then retries; see sessionRefresh.ts.
  useEffect(() => {
    const refresher = createSessionRefresher<Session>({
      loadStored: loadSession,
      refresh: refreshFrom('sync401'),
      onRefreshed: (next) => setSession((current) => (current && current.user.id === next.user.id ? next : current)),
      onRejected: (rejected) => {
        void clearSession('sync401_rejected');
        setSession((current) => (current?.user.id === rejected.user.id ? null : current));
        endSessionToSignIn();
      },
      onUnverifiable: () => setVerifyProblem(true), // keep the session; the notice offers Retry / Sign in again
    });
    sessionRefresher.current = refresher;
    setSyncSessionRefresher((stale) => refresher(stale as Session)); // the app only ever passes full Sessions to triggerSync
    return () => { sessionRefresher.current = null; setSyncSessionRefresher(null); };
  }, []);

  // Restore the stored session without destroying it on a transient failure (offline, 5xx).
  // Only an explicit server rejection of the refresh token ends the session; local data is never touched.
  useEffect(() => {
    // The first screen comes from local data at once; the refresh runs behind it, so a slow or sleeping server never delays launch.
    // A keystore that is not ready yet can fail to read; that is not "no session". Look twice before treating it as signed out, and
    // remember WHY there is no session so the sign-in screen can say so (see sessionNotices.ts). Nothing stored is ever deleted here.
    const readOnce = async () => { const first = await loadSessionDetailed(); return first.status === 'read_error' ? new Promise<Awaited<ReturnType<typeof loadSessionDetailed>>>((resolve) => setTimeout(() => loadSessionDetailed().then(resolve), 600)) : first; };
    readOnce().then((loaded) => {
      launchSessionStatus.current = loaded.status;
      const stored = loaded.status === 'ok' ? loaded.session : null;
      if (stored) setSession(stored);
      setAuthReady(true);
      if (!stored) return;
      void settledGate.then(() => restoreSession(stored, refreshFrom('launch'))).then(async (result) => {
        if (result.status === 'expired') { await clearSession('launch_expired'); endSessionToSignIn(); }
        if (result.status === 'unverified') setVerifyProblem(true);
        // Only apply this to the session it was started for (the person may have signed out meanwhile).
        setSession((current) => (current?.refresh_token === stored.refresh_token ? result.session : current));
        setSessionStale(result.status === 'offline');
      });
    }).catch(() => setAuthReady(true));
  }, []);

  // Why the app opened signed out (once the database is ready): the saved sign-in could not be read, or none was found although
  // this device was signed in before (a reinstall or restore). A first run shows nothing. "Session ended" (401) is set elsewhere.
  const launchSessionStatus = useRef<LoadStatus | null>(null);
  const launchNoticeDone = useRef(false);
  useEffect(() => {
    if (!authReady || !dbReady || launchNoticeDone.current) return;
    launchNoticeDone.current = true;
    const status = launchSessionStatus.current;
    if (!status || status === 'ok') return;
    void (async () => {
      const db = getServiceDb();
      const notice = launchNotice(status, await wasSignedIn(db).catch(() => false));
      if (!notice) return;
      if (notice === 'no_session') await setSignedInMarker(db, false).catch(() => undefined); // shown once
      if (!guestMode) { setAuthNotice(launchNoticeText(notice)); diag('notice_shown', { notice }); }
    })();
  }, [authReady, dbReady, guestMode]);

  // Keep the "this device was signed in" marker in step with the session: set while signed in, cleared when the app ends it.
  const previousSession = useRef<Session | null>(null);
  useEffect(() => {
    if (!dbReady) return;
    const had = previousSession.current; previousSession.current = session;
    let db; try { db = getServiceDb(); } catch { return; }
    if (session) void setSignedInMarker(db, true).catch(() => undefined);
    else if (had) void setSignedInMarker(db, false).catch(() => undefined);
  }, [session?.user.id, dbReady]); // eslint-disable-line react-hooks/exhaustive-deps

  // Initialize SQLite storage and load local categories
  useEffect(() => {
    let isMounted = true;
    initTransactionService().then(async () => {
      const chosen = await isGuestModeChosen();
      let storedName: string | null = null;
      try {
        const db = getServiceDb();
        storedName = await getDisplayName(db);
        if (isMounted && chosen && !storedName && await shouldPromptForName(db)) setNamePromptDue(true);
      } catch { /* no name yet: nothing breaks, the name is optional */ }
      if (isMounted) { setLocalName(storedName); setGuestMode(chosen); setDbReady(true); }
      const storedCats = await getCategories();
      if (isMounted && storedCats.length > 0) {
        setCategoriesList([...new Set(storedCats.map((c) => c.name))]);
      }
    }).catch((err) => {
      console.error('Failed to initialize local SQLite storage:', err);
      if (isMounted) setDbReady(true);
    });
    return () => { isMounted = false; };
  }, []);

  // Reactive transaction loading: scoped to the signed-in user, or to local guest records when in guest mode.
  const inGuest = !session && guestMode && !showAuth;
  useEffect(() => {
    onMainAccessChange(authReady && dbReady && (!!session || inGuest) && !showAuth && !namePromptDue && importPrompt === null);
  }, [authReady, dbReady, session, inGuest, showAuth, namePromptDue, importPrompt, onMainAccessChange]);
  useEffect(() => {
    let isMounted = true;
    if (session?.user?.id) {
      void getTransactions(session.user.id).then((storedTx) => {
        if (isMounted) { setTransactions(storedTx.map(toUiTransaction)); setTxLoading(false); }
      });
    } else if (inGuest && dbReady) {
      void getGuestTransactions().then((storedTx) => {
        if (isMounted) { setTransactions(storedTx.map(toUiTransaction)); setTxLoading(false); }
      });
    } else {
      setTransactions([]);
    }
    return () => { isMounted = false; };
  }, [session?.user?.id, inGuest, dbReady]);

  const reloadData = async () => {
    const owner = session?.user.id ?? null;
    const stored = owner ? await getTransactions(owner) : await getGuestTransactions();
    setTransactions(stored.map(toUiTransaction));
    setCatViews(await listCategories(getServiceDb(), owner));
    setDataTick((n) => n + 1);
    // Also covers changes that arrived by sync, e.g. resolved on another device.
    void runReviewPass(getServiceDb(), owner).catch(() => undefined);
  };
  reloadRef.current = reloadData;

  // Tapping a review notification. Links are held until the database and session are ready (cold start).
  useEffect(() => { setReviewNotifierPort(getNativeReviewNotifier()); setCheckInPort(getNativeCheckIn()); }, []);
  // Hand the saved check-in setting to the native alarm at every start (also repairs it after a data clear or update).
  useEffect(() => { if (dbReady && settled) void syncCheckInSchedule(getServiceDb()).catch(() => undefined); }, [dbReady, settled]);
  // Investment reminders belong to whoever is using the app: hand them over at start, on sign-in/out, when the currency
  // changes and on every return to the foreground (that also refreshes the dates ahead and repairs a cleared copy).
  useEffect(() => {
    if (!dbReady || !settled) return;
    requestInvestmentAlarmSync(scope, true);
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') requestInvestmentAlarmSync(scope, true); });
    return () => sub.remove();
  }, [dbReady, settled, scope, currency]);
  useEffect(() => {
    if (!dbReady || !settled) return;
    const refresh = () => { void refreshPaymentAlarms(session || inGuest ? scope : undefined); };
    refresh();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    return () => sub.remove();
  }, [dbReady, settled, scope, inGuest]);
  const handleReviewLink = useRef<(link: ReviewLink) => void>(() => undefined);
  handleReviewLink.current = (link) => {
    if (link.kind === 'quick-add') { setShowQuickAdd(true); return; }
    if (link.kind === 'scheduled-payments') { navTo('home'); setScheduleRequest(n => n + 1); return; }
    if (link.kind === 'investments') { setShowInvestments(true); return; }
    if (link.kind === 'queue') { setShowReview(true); return; }
    void resolveReviewTarget(getServiceDb(), scope, link.id).then((target) => {
      if (target.status === 'missing') { cancelReviewNotification(link.id); showToast('This transaction is no longer available.', 'info', 'review-missing'); return; }
      if (target.status === 'resolved') showToast('This transaction is already complete.', 'info', 'review-resolved');
      setReviewTxId(link.id);
    }).catch(() => undefined);
  };
  const reviewRouter = useRef(createReviewLinkRouter((link) => handleReviewLink.current(link))).current;
  useEffect(() => {
    void Linking.getInitialURL().then((url) => reviewRouter.receive(url)).catch(() => undefined);
    const sub = Linking.addEventListener('url', (event) => reviewRouter.receive(event.url));
    return () => sub.remove();
  }, [reviewRouter]);
  useEffect(() => { reviewRouter.setReady(authReady && dbReady && (!!session || inGuest)); }, [reviewRouter, authReady, dbReady, session, inGuest]);
  useEffect(() => {
    if (!dbReady) return;
    let live = true;
    listCategories(getServiceDb(), scope).then((c) => { if (live) setCatViews(c); }).catch(() => undefined);
    return () => { live = false; };
  }, [dbReady, scope, dataTick]);

  // Home money summary, derived from the saved SQLite records of the current scope (never from UI state).
  // Re-runs after every add/edit/delete/sync, because each of those replaces `transactions` or bumps `dataTick`.
  useEffect(() => {
    if (!dbReady) return;
    let live = true;
    let db;
    try { db = getServiceDb(); } catch { return; }
    getCashFlowSummary(db, scope).then((s) => { if (live) setCashFlow(s); }).catch(() => undefined);
    loadClassifications(db, scope).then((rows) => { if (live) setClassifications(rows); }).catch(() => undefined);
    getLedgerHealth(db, scope).then((h) => { if (live) setLedgerHealth(h); }).catch(() => undefined);
    linkedTransactionIds(db, scope).then((ids) => { if (live) setInvestLinked(ids); }).catch(() => undefined);
    return () => { live = false; };
  }, [dbReady, scope, transactions, dataTick]);

  // Recording a payment as an investment (or undoing it) changes what counts as spending: re-read every total.
  useEffect(() => onInvestmentTxnsChanged(() => setDataTick((n) => n + 1)), []);
  // Rows recorded as investments are neither income nor spending in the in-memory views either (see ledgerRules).
  const presentedTransactions = useMemo(() => transactions.map((tx) => {
    const kind = classifications.get(tx.id);
    return kind ? { ...tx, presentation_kind: kind } : tx;
  }), [transactions, classifications]);
  const homeTransactions = useMemo(() => (investLinked.size ? presentedTransactions.map((x) => (investLinked.has(x.id) ? { ...x, investment_linked: true } : x)) : presentedTransactions), [presentedTransactions, investLinked]);

  // A session restored while offline (or one the server could not verify) may hold an expired access token: try the refresh again.
  // Only a 401 ends the session. 400 / 403 / 422 keep it and show "Can't verify your sign-in"; a network failure just waits.
  const checkSignIn = useCallback(async (current: Session): Promise<'ok' | 'unverified' | 'ended' | 'unreachable'> => {
    try {
      const next = await refreshFrom('offlineRetry')(current);
      setSession((s) => (s && s.user.id === next.user.id ? next : s)); setSessionStale(false); setVerifyProblem(false);
      return 'ok';
    } catch (err) {
      const kind = refreshFailureKind(err);
      if (kind === 'rejected') { await clearSession('check_sign_in_rejected'); setSession(null); setSessionStale(false); setVerifyProblem(false); endSessionToSignIn(); return 'ended'; }
      if (kind === 'unverifiable') { setVerifyProblem(true); return 'unverified'; }
      return 'unreachable';
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!session || !(sessionStale || verifyProblem)) return;
    let cancelled = false;
    const retry = () => { if (!cancelled) void checkSignIn(session); };
    retry();
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') retry(); });
    return () => { cancelled = true; sub.remove(); };
  }, [session, sessionStale, verifyProblem, checkSignIn]);
  useEffect(() => { if (verifyProblem) diag('notice_shown', { notice: 'cant_verify' }); }, [verifyProblem]);
  // App state and network type are stamped on every diagnostics event, and their changes are events too.
  useEffect(() => {
    diagnostics.setContext({ app: AppState.currentState ?? undefined });
    const app = AppState.addEventListener('change', (state) => { diagnostics.setContext({ app: state }); diag('app_state', { state }); });
    const net = NetInfo.addEventListener((state) => { diagnostics.setContext({ net: state.type }); diag('network', { type: state.type, connected: !!state.isConnected }); });
    return () => { app.remove(); net(); };
  }, []);
  const retrySignInCheck = async () => {
    if (!session || verifyBusy) return;
    setVerifyBusy(true);
    const result = await checkSignIn(session);
    setVerifyBusy(false);
    if (result === 'unverified') showToast("Still can't verify your sign-in. Try again later or sign in again.", 'warning', 'verify-retry');
    else if (result === 'unreachable') showToast("Couldn't reach Velnora. Check your connection and try again.", 'warning', 'verify-retry');
  };
  // The person chose to sign in again: the stored tokens are cleared (local data stays), like after a 401 but with its own wording.
  const signInAgainFromNotice = async () => {
    await clearSession('sign_in_again_notice').catch(() => undefined);
    setAuthNotice("Sign in again to keep syncing. Your data on this device is preserved."); diag('notice_shown', { notice: 'sign_in_again' });
    void setGuestModeChosen(false).catch(() => undefined);
    setGuestMode(false); setSession(null); setSessionStale(false); setVerifyProblem(false); setAuthScreen('signin'); setShowAuth(true);
  };

  // A refreshed session that secure storage refused to write is kept in memory and retried (auth.ts); also try when the app returns.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') void flushPendingSession(); });
    return () => sub.remove();
  }, []);

  // The sync engine watches the network itself (NetInfo): when connectivity returns it runs a cycle without the person doing anything.
  // It asks for the CURRENT session each time, so a refreshed token is used and a signed-out app syncs nothing.
  const latestSession = useRef<Session | null>(null);
  latestSession.current = session;
  useEffect(() => {
    if (!settled || !session?.user.id) return;
    void startSyncEngine(async () => latestSession.current).catch(() => undefined);
    return () => stopSyncEngine();
  }, [session?.user.id, settled]);

  useEffect(() => {
    if (!session || !settled) return;
    const run = () => { void syncPendingTransactions(session).then(() => reloadData()).catch(() => undefined); };
    run();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') run();
    });
    return () => subscription.remove();
  }, [session, settled]);

  // Durable SMS pipeline: the native receiver stages every bank SMS (even when the app is closed); here we drain the
  // events for the current scope — the signed-in account's own events, or guest-scope events in guest mode — and refresh
  // the dashboard immediately. Signed-in transactions are queued for sync by the service; guest ones stay on the device.
  useEffect(() => {
    configureSupportedSenderPatterns(smsRules.map((rule) => rule.senderPattern));
    if (!dbReady || !settled || (!session && !inGuest)) return;
    let active = true;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    const drain = async (returnedToApp = false) => {
      try {
        // Category buttons tapped on notifications are applied first (they may have been queued while the app was closed).
        const actions = await drainNativeReviewActions(session).catch(() => null);
        const summary = await drainNativeStagedSms(session, smsRules);
        // A background task may have saved payments while the app was away, so coming back always refreshes.
        if (active && summary && (summary.saved > 0 || summary.duplicates > 0) || (active && actions && actions.applied > 0) || (active && returnedToApp)) await reloadData();
        if (active && summary && summary.processed > 0) {
          if (settleTimer) clearTimeout(settleTimer);
          settleTimer = setTimeout(() => { void reloadData().catch(() => undefined); }, REVIEW_SETTLE_MS + 500); // lets the second source arrive first
        }
        if (active && summary && summary.saved > 0) {
          if (active) showToast(`${summary.saved} bank transaction${summary.saved === 1 ? '' : 's'} detected`, 'success', 'sms-detected');
        }
      } catch {
        console.warn('Staged SMS drain failed; events remain staged for retry');
        void logCaptureEvent('queue', 'held', 'drain_failed');
      } finally {
        if (active) setSmsStatusTick((n) => n + 1);
      }
    };
    // Signed in: stamp new SMS with this account. Guest: clear the stamp so new SMS belong to the guest scope.
    const stamped = session ? recordSmsOwner(session.user.id) : clearSmsOwner();
    void stamped.then(() => drain(), () => drain());
    const staged = addSmsStagedListener(() => { void drain(); });
    const appState = AppState.addEventListener('change', (state) => { if (state === 'active') void drain(true); });
    return () => { active = false; if (settleTimer) clearTimeout(settleTimer); staged?.remove(); appState.remove(); };
  }, [session, inGuest, dbReady, settled]); // eslint-disable-line react-hooks/exhaustive-deps

  const finishAuthentication = async (next: Session) => {
    await saveSession(next);
    // Guest data is never attached silently: ask first, and only if there is something to import.
    const guest = await getGuestDataSummary().catch(() => ({ transactionCount: 0, budgetCount: 0, categoryCount: 0, expectedCount: 0 }));
    const guestSplits = await countGuestSplitData(getServiceDb()).catch(() => 0);
    const guestPayments = await getServiceDb().getFirstAsync('SELECT 1 FROM payment_schedules WHERE user_id IS NULL LIMIT 1').catch(() => null);
    const guestInvest = await countGuestInvestmentData(getServiceDb()).catch(() => 0);
    setSession(next);
    setSessionStale(false);
    setShowAuth(false);
    setPassword('');
    setConfirmPassword('');
    setGuestMode(false);
    void setGuestModeChosen(false).catch(() => undefined);
    if (guest.transactionCount + guest.budgetCount + guest.categoryCount + guest.expectedCount + guestSplits + guestInvest > 0 || guestPayments) {
      setImportPrompt({ count: guest.transactionCount });
    }
  };

  const runAuthRequest = async (work: () => Promise<void>, googleStep?: GoogleAuthStep) => {
    if (authInFlight.current) return;
    if (googleStep && Date.now() < googleRetryAt.current) {
      setGoogleError(`Too many attempts. Try again in ${Math.ceil((googleRetryAt.current - Date.now()) / 1000)} seconds.`);
      return;
    }
    authInFlight.current = true;
    setAuthBusy(true);
    setAuthError('');
    setGoogleError('');
    if (googleStep) setGoogleBusy(true);
    try {
      await work();
    } catch (caught) {
      if (googleStep) {
        const failure = googleAuthFailure(caught, googleStep);
        if (failure.retryAfter) googleRetryAt.current = Date.now() + failure.retryAfter * 1000;
        if (failure.restart) clearGooglePrompt();
        setGoogleError(failure.message);
      } else {
        setAuthError(caught instanceof Error ? caught.message : 'Authentication failed. Try again.');
      }
    } finally {
      authInFlight.current = false;
      setGoogleBusy(false);
      setAuthBusy(false);
    }
  };

  const clearGooglePrompt = () => {
    setGooglePending(null);
    setGoogleName('');
    setGoogleTerms(false);
    setPassword('');
    setShowPassword(false);
  };

  const startGoogle = () => runAuthRequest(async () => {
    const selection = await chooseGoogleAccount();
    if (selection.status === 'cancelled') return;
    if (selection.status === 'error') {
      setGoogleError(selection.message);
      return;
    }
    const result = await googleAuth.start(selection.idToken);
    clearGooglePrompt();
    setAuthNotice('');
    if (result.status === 'signed_in') {
      await finishAuthentication(result.session);
    } else if (result.status === 'registration_required') {
      setGoogleName(result.suggested_name);
      setGooglePending({ kind: 'registration', email: result.email, idToken: selection.idToken });
    } else {
      setEmail(result.email);
      setAuthScreen('signin');
      setGooglePending({
        kind: 'link', email: result.email, proof: result.linking_proof,
        expiresAt: Date.now() + result.expires_in * 1000,
      });
    }
  }, 'start');

  const submitGoogle = () => {
    if (authInFlight.current || !googlePending) return;
    if (googlePending.kind === 'registration') {
      const name = googleName.trim();
      if (!name || !googleTerms) {
        setGoogleError('Confirm your name and accept the terms to create your account.');
        return;
      }
      return runAuthRequest(async () => {
        const next = await googleAuth.register(googlePending.idToken, name);
        clearGooglePrompt();
        await finishAuthentication(next);
        onOnboardingComplete();
      }, 'registration');
    }
    if (Date.now() >= googlePending.expiresAt) {
      clearGooglePrompt();
      setGoogleError('The link request expired. Choose Continue with Google again.');
      return;
    }
    if (!password) {
      setGoogleError('Enter your Velnora password.');
      return;
    }
    return runAuthRequest(async () => {
      const next = await googleAuth.link(googlePending.proof, password);
      clearGooglePrompt();
      await finishAuthentication(next);
    }, 'link');
  };

  const submitAuth = async (screen: 'signup' | 'signin') => {
    const normalizedEmail = email.trim().toLowerCase();
    const error = !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) ? 'Enter a valid email address.' : screen === 'signup' && (!fullName.trim() || password.length < 8 || !/[A-Z]/.test(password) || !/\d/.test(password) || password !== confirmPassword || !termsAccepted) ? 'Complete the sign-up fields, password requirements, and terms.' : screen === 'signin' && !password ? 'Enter your password.' : '';
    if (error) { setAuthError(error); return; }
    await runAuthRequest(async () => {
      const next = screen === 'signup' ? await register(fullName.trim(), normalizedEmail, password) : await login(normalizedEmail, password);
      await finishAuthentication(next);
      if (screen === 'signup') onOnboardingComplete();
    });
  };
  const submitForgot = () => runAuthRequest(async () => {
    await requestPasswordReset(email.trim().toLowerCase());
    setAuthNotice('Password reset delivery is not configured in this environment.');
  });

  /** Category names offered for a type (the form only ever shows and saves categories of the selected type). */
  const categoriesFor = (dir: Direction): string[] => {
    const names = catViews.filter((c) => c.type === dir).map((c) => c.name);
    return names.length ? names : dir === 'income' ? DEFAULT_INCOME_CATEGORIES : DEFAULT_CATEGORIES;
  };
  const lastManualEntry = (dir: Direction, ordinaryOnly = false) => transactions.reduce<Transaction | undefined>((latest, entry) => {
    if (entry.deleted_at || entry.direction !== dir || entry.source !== 'manual' || (ordinaryOnly && classifications.has(entry.id))) return latest;
    return !latest || entry.created_at > latest.created_at ? entry : latest;
  }, undefined);
  const lastCategoryFor = (dir: Direction) => {
    const choices = categoriesFor(dir);
    const last = lastManualEntry(dir, true);
    return choices.find((name) => name.toLowerCase() === last?.category.toLowerCase()) ?? choices[0];
  };
  const formCategories = categoriesFor(direction);
  /** Every entry point opens the form through here, so the type is always explicit and never left over from last time. */
  const openForm = (dir: Direction) => {
    setSearchingCounterparty(false);
    setDirection(dir);
    setCategory(lastCategoryFor(dir));
    const previous = lastManualEntry(dir);
    setTxAccount(previous && (previous.bank_name || previous.account_last4) ? { bank_name: previous.bank_name ?? null, account_last4: previous.account_last4 ?? null } : null);
    setAmount(''); setCounterparty(''); setFormError(''); setAttachDraft(EMPTY_DRAFT); setReceiptRef(null); setReceiptNote('');
    setTxDate(localYmd()); setTxTime(localHm()); setDateTouched(false); setTimeTouched(false); setCategoryTouched(false);
    split.reset();
    setShowForm(true);
  };
  const chooseDirection = (dir: Direction) => {
    setDirection(dir); setFormError('');
    setCategory(lastCategoryFor(dir));
  };
  const manualAmount = amount.replace(/,/g, '').trim();
  const manualPaise = parseMoneyToPaise(manualAmount);
  const validManualEntry = /^\d*(\.\d{0,2})?$/.test(manualAmount) && manualPaise !== null && manualPaise > 0 && !!counterparty.trim()
    && (!(dateTouched || timeTouched) || !!parseLocalDateTime(txDate, timeTouched ? txTime : localHm()))
    && (direction !== 'expense' || !split.draft.enabled || (split.draft.participants.length > 1 && evaluateDraft(split.draft, manualPaise).ok));
  const closeForm = () => { Keyboard.dismiss(); setSearchingCounterparty(false); setShowForm(false); };

  const addTransaction = async () => {
    if (savingRef.current) return;
    const typed = amount.replace(/,/g, '').trim();
    const value = Number(typed);
    if (!/^\d*\.?\d*$/.test(typed) || !typed || !Number.isFinite(value) || value <= 0) { setFormError('Enter an amount greater than zero.'); return; }
    if (!/^\d*(\.\d{0,2})?$/.test(typed)) { setFormError('Use at most two decimal places.'); return; }
    if (!counterparty.trim()) { setFormError(direction === 'income' ? 'Enter who paid you.' : 'Enter who you paid.'); return; }
    // The saved category must belong to the selected type; fall back to that type's first category.
    const savedCategory = formCategories.find((n) => n.toLowerCase() === category.toLowerCase()) ?? formCategories[0];
    const savedDirection: Direction = direction; // captured once: exactly what the toggle shows
    // Untouched date/time → stamped "now" by the repository, exactly as before. A chosen date/time is combined in device-local time.
    const picked = dateTouched || timeTouched;
    const when = picked ? parseLocalDateTime(txDate, timeTouched ? txTime : localHm()) : null;
    if (picked && !when) { setFormError('Select a valid date and time.'); return; }
    // A split is checked in full BEFORE anything is written, so a bad split never leaves a half-saved payment.
    const totalPaise = parseMoneyToPaise(typed);
    const splitEval = split.draft.enabled && direction === 'expense' ? evaluateDraft(split.draft, totalPaise) : null;
    if (splitEval && !splitEval.ok) { split.markAttempted(); setFormError(splitEval.error ?? 'Check the split.'); return; }
    setFormError('');
    savingRef.current = true; setSaving(true);
    try {
      if (splitEval?.input && !splitEval.paidByMe) {
        // Someone else paid: nothing left the owner's bank, so only the split (their share) is recorded.
        await createSplitExpense(getServiceDb(), scope, { ...splitEval.input, groupId: split.draft.groupId, title: counterparty.trim(), category: savedCategory, totalPaise: totalPaise!, expenseDate: when ?? new Date().toISOString(), note: receiptNote.trim() || null });
        if (draftChanges(attachDraft).added.length) showToast('Attachments need a payment of yours, so none were saved.', 'warning', 'attach-failed');
        hapticSuccess(); showToast('Split saved. Your share counts in your spending.', 'success', 'split-saved'); setDataTick((n) => n + 1); closeForm(); return;
      }
      const created = await recordAddTransaction({
        amount: value,
        direction: savedDirection,
        counterparty: counterparty.trim(),
        category: savedCategory,
        description: receiptNote.trim() || (savedDirection === 'income' ? `Received from ${counterparty.trim()}` : `Paid to ${counterparty.trim()}`),
        source: 'manual',
        ...(receiptRef ? { reference_id: receiptRef } : {}),
        ...(when ? { transaction_date: when } : {}),
        // The bank it came from or went to: the account's estimated balance follows it.
        ...(txAccount ? { bank_name: txAccount.bank_name, account_last4: txAccount.account_last4 } : {}),
      }, session);
      notices.localSave(savedDirection, !!session);
      if (splitEval?.input) {
        try { await createSplitExpense(getServiceDb(), scope, { ...splitEval.input, groupId: split.draft.groupId, transactionId: created.id, title: created.counterparty, category: created.category, totalPaise: created.amount_paise, expenseDate: created.transaction_date }); hapticSuccess(); }
        catch { showToast('The payment was saved, but the split could not be. Open it and tap Split this.', 'warning', 'split-failed'); }
      }
      // Attachments are stored after the transaction (they reference its id). Each is stored on its own, so one unreadable
      // image never loses the transaction or the other images.
      const attachChanges = draftChanges(attachDraft);
      if (attachChanges.added.length) {
        const res = await commitAttachmentChanges(getServiceDb(), expoAttachmentFs, session, created.id, attachChanges).catch(() => ({ added: 0, removed: 0, failed: attachChanges.added.length }));
        if (res.failed > 0) showToast(`${res.failed} attachment${res.failed === 1 ? '' : 's'} could not be saved. The transaction was saved.`, 'warning', 'attach-failed');
        if (session && res.added > 0) void syncPendingTransactions(session).catch(() => undefined);
      }
      setAttachDraft(EMPTY_DRAFT);
      // A payment from/to someone with a pending expected amount: exact matches settle automatically; otherwise ask.
      try {
        const open = (await findOpenForPerson(getServiceDb(), scope, created.counterparty, created.direction === 'income' ? 'receive' : 'pay')).filter((e) => !e.payments.some((p) => p.transaction_id === created.id));
        const target = open.find((e) => outstandingPaise(e) >= created.amount_paise) ?? open[0];
        if (target) {
          const apply = Math.min(created.amount_paise, outstandingPaise(target));
          Alert.alert('Apply to expected payment?', `${toTitleCase(target.person)} was expected to ${target.direction === 'receive' ? 'pay you' : 'be paid'} ${money(outstandingPaise(target) / 100)}${target.note ? ` (${target.note})` : ''}. Count ${money(apply / 100)} of this transaction towards it?`, [
            { text: 'Not now', style: 'cancel' },
            { text: 'Apply', onPress: () => { void recordPayment(getServiceDb(), scope, target.id, { amountPaise: apply, transactionId: created.id }).then(() => { setDataTick((n) => n + 1); if (session) void syncPendingTransactions(session); }).catch(() => undefined); } },
          ]);
        }
      } catch { /* the prompt is a convenience; the transaction is already saved */ }
      const uiRecord = toUiTransaction(created);
      setTransactions((current) => [uiRecord, ...current.filter((item) => item.id !== uiRecord.id)]);
      setDataTick((n) => n + 1); // refresh analytics, budgets and the cash-flow summary
      setAmount('');
      setCounterparty('');
      setTxAccount(null);
      closeForm();
    } catch (err) {
      console.error('Failed to record transaction in local SQLite database:', err);
      setFormError('Could not save the transaction. Nothing was recorded; please try again.');
    } finally {
      savingRef.current = false; setSaving(false);
    }
  };

  // The name is saved BEFORE guest mode starts, so Home never shows without it. A failed save throws and the name screen says so.
  const continueAsGuest = async (name: string) => {
    const db = getServiceDb();
    if (!(await setDisplayName(db, name))) throw new Error('Invalid name');
    await markNamePrompted(db).catch(() => undefined);
    setLocalName(await getDisplayName(db));
    try { await setGuestModeChosen(true); } catch { /* guest mode still works for this run */ }
    setGuestMode(true); setShowAuth(false);
    onOnboardingComplete();
  };
  const saveName = async (name: string) => {
    const db = getServiceDb();
    if (!(await setDisplayName(db, name))) throw new Error('Invalid name');
    await markNamePrompted(db).catch(() => undefined);
    setLocalName(await getDisplayName(db)); setNamePromptDue(false);
  };
  const dismissNamePrompt = () => { setNamePromptDue(false); void markNamePrompted(getServiceDb()).catch(() => undefined); };
  const confirmImport = async () => {
    if (!session) return;
    setImportBusy(true);
    try {
      const result = await importGuestData(session.user.id);
      void refreshPaymentAlarms(session.user.id);
      setImportNotice(`Imported ${result.imported} transaction${result.imported === 1 ? '' : 's'}${result.skippedDuplicates ? ` (${result.skippedDuplicates} duplicate${result.skippedDuplicates === 1 ? '' : 's'} skipped)` : ''}. They will sync when online.`);
      await reloadData();
      void syncPendingTransactions(session);
    } catch { setImportNotice('Import failed. Nothing was changed; your local data is intact.'); }
    finally { setImportBusy(false); setImportPrompt(null); }
  };
  useEffect(() => {
    if (!dbReady) return;
    let cancelled = false;
    const order: Tab[] = ['transactions', 'people', 'analytics', 'budgets'];
    // After the first screen has settled: one tab at a time, spaced out so a tap is never queued behind a mount.
    const timers = order.map((t, i) => setTimeout(() => { if (!cancelled) setVisited((v) => (v.has(t) ? v : new Set(v).add(t))); }, 1500 + i * 400));
    return () => { cancelled = true; timers.forEach(clearTimeout); };
  }, [dbReady]);
  const openAuth = (screen: 'signin' | 'signup') => { setAuthScreen(screen); setShowAuth(true); };
  const openSplitFriends = () => { navTo('people'); setPeoplePreset('people'); };
  const openPayables = (itemId?: string) => { navTo('people'); setPeoplePreset('expected'); setPayTarget({ nonce: Date.now(), itemId }); };
  /** Home Quick Access: each shortcut opens an EXISTING flow (no new screens or financial logic). */
  const quickAccess = (id: QuickAccessId) => {
    if (id === 'add') { openForm('expense'); return; }                                  // the transaction form (type switch inside)
    if (id === 'expected') { navTo('people'); setPeoplePreset('expected'); return; }   // People -> Expected payments
    if (id === 'report') { navTo('analytics'); setAnalyticsPreset('report'); return; } // Analytics -> Monthly report
    if (id === 'investments') { setShowInvestments(true); return; }                     // Investments page (local only)
    openSplitFriends();
  };

  if (!themeReady) return null; // a few ms: avoids drawing the default theme before the saved one is known
  if (!authReady || !dbReady) return <AuthLoading colors={colors} />;
  if (!session && !inGuest) return <AuthScreens onGuest={continueAsGuest} screen={authScreen} welcomeDark={welcomeDark}
    setScreen={screen => { setGoogleError(''); setAuthScreen(screen); }}
    fullName={fullName} setFullName={setFullName} email={email} setEmail={setEmail} password={password} setPassword={setPassword}
    confirmPassword={confirmPassword} setConfirmPassword={setConfirmPassword} showPassword={showPassword} setShowPassword={setShowPassword}
    termsAccepted={termsAccepted} setTermsAccepted={setTermsAccepted} busy={authBusy} error={authError} notice={authNotice}
    onSubmit={submitAuth} onForgot={submitForgot} colors={colors}
    google={{
      busy: googleBusy, error: googleError, pending: googlePending && { kind: googlePending.kind, email: googlePending.email },
      name: googleName, setName: value => { setGoogleName(value); setGoogleError(''); },
      terms: googleTerms, setTerms: setGoogleTerms, onStart: () => void startGoogle(), onSubmit: () => void submitGoogle(),
      onCancel: () => { clearGooglePrompt(); setGoogleError(''); }, clearError: () => setGoogleError(''),
    }} />;

  return <SafeAreaView edges={['top', 'left', 'right']} style={[styles.safe, { backgroundColor: colors.canvas }]}><StatusBar style={dark ? 'light' : 'dark'} /><NameSheet visible={namePromptDue && inGuest && settled} colors={colors} onSave={saveName} onClose={dismissNamePrompt} /><View style={styles.shell}>
    <ScrollView ref={scrollRef} onScroll={(e) => { const n = e.nativeEvent; scrollY.current[tab] = n.contentOffset.y; if (n.contentSize.height - (n.contentOffset.y + n.layoutMeasurement.height) < 1200) notifyNearEnd(); }} scrollEventThrottle={64} keyboardDismissMode="on-drag"
      contentContainerStyle={[styles.content, narrow && { padding: 16 }, { paddingBottom: keyboard ? keyboard + 24 : insets.bottom + floatingFabOffset + floatingControls.fabSize + floatingControls.contentGap }]} keyboardShouldPersistTaps="handled"><View ref={contentRef} collapsable={false}>
      {tab === 'home' ? <HomeHeader initial={initialOf(shownName)} name={shownName ?? undefined} photoUri={photoUri} reviewCount={ledgerHealth.needsReviewCount} colors={colors} dark={dark} onProfile={() => navTo('profile')} onSearch={() => { navTo('transactions'); setTxSearchRequest((r) => ({ n: r.n + 1, open: true })); }} onNotifications={() => setShowReview(true)} />
      : <View style={styles.header}><View><Text style={[styles.overline, { color: ['people', 'analytics', 'budgets'].includes(tab) ? palette.report : palette.accentText }, tab === 'transactions' && { fontWeight: '500', letterSpacing: 2 }]}>VELNORA</Text><Text style={[styles.title, { color: colors.text }, tab === 'profile' && { fontSize: 26, fontWeight: '500' }, tab === 'transactions' && { fontSize: 26, lineHeight: 32, fontWeight: '600' }]}>{tab.charAt(0).toUpperCase() + tab.slice(1)}</Text></View><View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>{tab === 'transactions' ? <>
        <Pressable style={[styles.iconButton, { width: 44, height: 44, borderRadius: 22, backgroundColor: txHeader.dateActive ? tint(palette.emerald, 0.14) : colors.card, borderColor: txHeader.dateActive ? palette.emerald : colors.border }]} onPress={() => setTxDateRequest((n) => n + 1)} accessibilityRole="button" accessibilityLabel={txHeader.dateActive ? 'Change date filter' : 'Filter by date'}><CalendarDays size={19} color={txHeader.dateActive ? palette.accentText : colors.text} /></Pressable>
        <Pressable style={[styles.iconButton, { width: 44, height: 44, borderRadius: 22, backgroundColor: txHeader.searchOpen ? tint(palette.emerald, 0.14) : colors.card, borderColor: txHeader.searchOpen ? palette.emerald : colors.border }]} onPress={() => setTxSearchRequest((r) => ({ n: r.n + 1 }))} accessibilityRole="button" accessibilityLabel={txHeader.searchOpen ? 'Close search' : 'Search transactions'} accessibilityState={{ expanded: txHeader.searchOpen }}><Search size={19} color={txHeader.searchOpen ? palette.accentText : colors.text} /></Pressable>
      </> : null}{tab === 'profile' ? <Pressable style={[styles.iconButton, { backgroundColor: colors.card, borderColor: colors.border }]} onPress={() => setShowSettings(true)} accessibilityRole="button" accessibilityLabel="Open settings" hitSlop={4}><Settings size={20} color={colors.muted} /></Pressable> : <Pressable style={[styles.iconButton, { backgroundColor: colors.card, borderColor: colors.border, overflow: 'hidden' }]} onPress={() => changeTab('profile')} accessibilityRole="button" accessibilityLabel="Open profile">{photoUri ? <Image source={{ uri: photoUri }} style={{ width: '100%', height: '100%' }} resizeMode="cover" accessibilityIgnoresInvertColors /> : <Text style={[styles.avatarText, { color: colors.text }]}>{initialOf(shownName)}</Text>}</Pressable>}</View></View>}
      {!session && <Text style={[styles.caption, { color: colors.muted, marginBottom: 12 }]}>Stored on this device only</Text>}
      {importNotice ? <Text style={styles.noticeText}>{importNotice}</Text> : null}
      {session && verifyProblem ? <SignInCheckNotice colors={colors} busy={verifyBusy} onRetry={() => void retrySignInCheck()} onSignInAgain={() => void signInAgainFromNotice()} /> : null}
      {tab === 'home' ? <SyncStatus offline={!!session && sessionStale && !verifyProblem} colors={colors} />
        : session && sessionStale && !verifyProblem ? <Text style={[styles.caption, { color: colors.muted, marginBottom: 12 }]}>Offline · working from local data; sync resumes when you reconnect.</Text> : null}
      <Animated.View style={{ opacity: enter.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1] }), transform: [{ translateX: enter.interpolate({ inputRange: [0, 1], outputRange: [slideDir.current * TAB_ENTER.offsetDp, 0] }) }] }}>
      {visited.has('home') && <KeepAlive active={tab === 'home'}><HomeScreen scheduleRequest={scheduleRequest} scope={scope} onOpen={setOpenTx} categories={catViews} onRetrySync={retrySync} transactions={homeTransactions} cashFlow={cashFlow} health={ledgerHealth} onReview={() => setShowReview(true)} colors={colors} dark={dark} onAddExpense={() => openForm('expense')} onViewAll={() => navTo('transactions')} onAnalytics={() => navTo('analytics')}
        onTransactions={(type) => { navTo('transactions'); setTxPreset(type); }} onQuickAccess={(id) => quickAccess(id)}
          dataTick={dataTick} onSplitDues={openSplitFriends} onPayables={openPayables} onAccounts={() => setShowAccounts(true)} onGallery={() => setShowGallery(true)} /></KeepAlive>}
      {visited.has('transactions') && <KeepAlive active={tab === 'transactions'}><TransactionsView scope={scope} active={tab === 'transactions'} key={`${drillCategory ?? 'all'}-${txPreset}-${drillRange?.from ?? ''}-${drillRange?.to ?? ''}`} initialRange={drillRange} transactions={presentedTransactions} categories={catViews} colors={colors} loading={txLoading} online={online} onOpen={setOpenTx} onAdd={() => openForm('expense')} initialCategory={drillCategory} initialType={txPreset} onRetrySync={retrySync} dateRequest={txDateRequest} searchRequest={txSearchRequest} onHeaderState={setTxHeader} /></KeepAlive>}
      {visited.has('analytics') && <KeepAlive active={tab === 'analytics'}><AnalyticsView key={analyticsPreset + analyticsPeriod} initialPeriod={analyticsPeriod} scope={scope} colors={colors} refreshKey={dataTick} initialSection={analyticsPreset} onDrill={(c, range) => { setTxPreset('all'); setDrillCategory(c); setDrillRange(range); changeTab('transactions'); }} /></KeepAlive>}
      {visited.has('budgets') && <KeepAlive active={tab === 'budgets'}><BudgetsView onSeeSpending={(period) => { navTo('analytics'); setAnalyticsPeriod(period); }} scope={scope} categories={catViews} colors={colors} refreshKey={dataTick} /></KeepAlive>}
            {visited.has('people') && <KeepAlive active={tab === 'people'}><PeopleView key={`${peoplePreset}:${payTarget?.nonce ?? 0}`} initialTab={peoplePreset} initialFilter={payTarget ? 'pay' : undefined} initialExpectedId={payTarget?.itemId} transactions={transactions} categories={catViews} session={session} colors={colors} refreshKey={dataTick} onOpenTx={setOpenTx} onRetryTx={retrySync} onChanged={() => void reloadData()} onAddTransaction={() => openForm('expense')}
              onAddSplit={(g) => { openForm('expense'); split.reset(g ? setGroup({ ...emptyDraft(), enabled: true }, g.id, g.memberIds) : { ...emptyDraft(), enabled: true }); }} /></KeepAlive>}
      {visited.has('profile') && <KeepAlive active={tab === 'profile'}><ProfileView refreshKey={dataTick} active={tab === 'profile' && !showSettings} onEditProfile={() => { setEditProfileName(true); setShowSettings(true); }} session={session} displayName={shownName} photoUri={photoUri} colors={colors} transactions={transactions} cashFlow={cashFlow} health={ledgerHealth} online={online} lockEnabled={lockEnabled} lockBusy={lockBusy} onLockChange={onLockChange} onOpenSettings={() => setShowSettings(true)} onOpenPrivacy={() => setShowPrivacy(true)}
        onOpenCategories={() => setShowCats(true)} onOpenAliases={() => setShowAliases(true)} reviewCount={ledgerHealth.needsReviewCount} onOpenReview={() => setShowReview(true)} onOpenAccounts={() => setShowAccounts(true)} onOpenInvestments={() => setShowInvestments(true)} onOpenGallery={() => setShowGallery(true)} onOpenImport={() => setShowImport('csv')} onOpenImportPdf={() => setShowImport('pdf')} onSignIn={() => openAuth('signin')} onCreate={() => openAuth('signup')}
        onLogout={async () => { if (!session) return; const userId = session.user.id; try { await logout(session); } catch { Alert.alert('Could not sign out', 'Velnora could not clear your saved sign-in. Please try again.'); return; } clearGoogleSignIn(); setSession(null); setSessionStale(false); setTransactions([]); setAuthScreen('welcome'); setShowAuth(true); void clearReviewNotifications(getServiceDb(), userId).catch(() => undefined); }} /></KeepAlive>}
      </Animated.View>
    </View></ScrollView>
    {!keyboard && <Pressable style={({ pressed }) => [styles.fab, { bottom: insets.bottom + floatingFabOffset, backgroundColor: palette.purpleFill }, pressed && { opacity: 0.9, transform: [{ scale: 0.96 }] }]} onPress={() => openForm('expense')} accessibilityRole="button" accessibilityLabel="Add transaction"><Plus color={palette.onNavy} size={24} strokeWidth={2.4} /></Pressable>}
    <ToastHost bottom={insets.bottom + floatingFabOffset + floatingControls.fabSize + 8} />
    {!keyboard && <FloatingNav active={tab} onSelect={navTo} colors={colors} />}
  </View>
  <Modal visible={importPrompt !== null} transparent animationType="fade" onRequestClose={() => setImportPrompt(null)}><View style={styles.modalBackdrop}><View style={[styles.modal, { backgroundColor: colors.card }]}>
    <Text style={[styles.modalTitle, { color: colors.text }]}>Import local data?</Text>
    <Text style={[styles.caption, { color: colors.muted, marginVertical: 12 }]}>{importPrompt?.count ?? 0} transaction{importPrompt?.count === 1 ? '' : 's'} recorded without an account exist on this device. Importing associates them with {session?.user.email ?? 'this account'} and uploads them to sync. If you cancel, they stay on this device, separate from your account, and nothing is uploaded.</Text>
    <Pressable disabled={importBusy} style={styles.primaryButton} onPress={() => void confirmImport()}><Text style={styles.primaryButtonText}>{importBusy ? 'Importing...' : 'Import and sync'}</Text></Pressable>
    <Pressable disabled={importBusy} onPress={() => setImportPrompt(null)}><Text style={[styles.link, { textAlign: 'center', marginTop: 16 }]}>Not now</Text></Pressable>
  </View></View></Modal>
  <QuickAddSheet visible={showQuickAdd} session={session} scope={scope} colors={colors} onClose={() => setShowQuickAdd(false)} onSaved={(created) => {
    setShowQuickAdd(false); confirmCheckInToday();
    const uiRecord = toUiTransaction(created);
    setTransactions((current) => [uiRecord, ...current.filter((item) => item.id !== uiRecord.id)]);
    setDataTick((n) => n + 1); // reports, charts and the cash-flow summary re-read the saved ledger
    notices.localSave('expense', !!session);
  }} />
  <ReviewSheet visible={showReview} session={session} colors={colors} onClose={() => setShowReview(false)} onComplete={setReviewTxId} />
  <CompleteTransactionSheet transactionId={reviewTxId} session={session} categories={catViews} colors={colors} onClose={() => setReviewTxId(null)} onChanged={() => void reloadData()} onEdit={(t) => { setOpenTxMode('edit'); setOpenTxState(t); }} />
  <AccountsSheet visible={showAccounts} scope={scope} colors={colors} refreshKey={dataTick} onClose={() => setShowAccounts(false)} onChanged={() => void reloadData()} />
  <InvestmentsPage visible={showInvestments} scope={scope} colors={colors} onClose={() => setShowInvestments(false)} onOpenAccounts={() => { setShowInvestments(false); setShowAccounts(true); }} />
  <GalleryPage key={scope ?? 'guest'} visible={showGallery} scope={scope} session={session} categories={catViews} colors={colors} refreshKey={dataTick} online={online} onRetry={retrySync}
    onClose={() => setShowGallery(false)} onChanged={() => void reloadData()} />
  <StatementImportSheet visible={showImport !== null} mode={showImport ?? 'csv'} scope={scope} session={session} categories={catViews} refreshSession={(stale) => sessionRefresher.current?.(stale) ?? Promise.resolve(null)} colors={colors} onClose={() => setShowImport(null)} onImported={() => { void reloadData(); if (session) void syncPendingTransactions(session); }} />
  <Sheet visible={showForm} onClose={closeForm} title="New transaction" handlesOnly colors={colors} footer={<>
    {formError && <Text style={{ color: palette.expenseText, marginBottom: 8 }} accessibilityLiveRegion="polite">{formError}</Text>}
    <PillButton colors={colors} kind="filled" height={50} disabled={saving || !validManualEntry}
      label={saving ? 'Saving…' : direction === 'income' ? 'Save income' : split.draft.enabled ? 'Save and split' : 'Save expense'}
      onPress={() => void addTransaction()} />
  </>}>
    <Text accessibilityRole="header" style={{ color: colors.text, fontSize: 20, fontWeight: '500', marginBottom: 10 }}>New transaction</Text>
    <Segmented purple value={direction} onChange={chooseDirection} colors={colors} options={[['expense', 'Expense'], ['income', 'Income']] as const} />
    <Text style={{ color: colors.muted, fontSize: 12, textAlign: 'center', marginTop: 15 }}>Amount</Text>
    <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6, minHeight: 70 }}>
      <Text style={{ color: colors.text, fontSize: 30 }}>{currencySymbol()}</Text>
      {showForm && <TextInput value={amount} onChangeText={(t) => { setAmount(t); if (formError) setFormError(''); }}
        autoFocus keyboardType="decimal-pad" returnKeyType="done" onSubmitEditing={Keyboard.dismiss} selectionColor={palette.report} cursorColor={palette.report}
        placeholder="0" placeholderTextColor={colors.muted} accessibilityLabel="Amount" style={{ color: colors.text, fontSize: 44, fontWeight: '500', minWidth: 44, maxWidth: '82%', textAlign: 'center' }} />}
    </View>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 12, borderRadius: radius.md, backgroundColor: colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, marginBottom: 12 }}>
      <UserRound size={18} color={palette.report} />
      <Input purple colors={colors} value={counterparty} onChangeText={(t) => { setCounterparty(t); setSearchingCounterparty(true); if (formError) setFormError(''); }}
        placeholder={direction === 'income' ? 'Received from (for example, Salary)' : 'Paid to (for example, Grocery store)'}
        returnKeyType="done" autoCapitalize="words" onSubmitEditing={Keyboard.dismiss} accessibilityLabel={direction === 'income' ? 'Received from' : 'Paid to'}
        style={{ flex: 1, paddingLeft: 0, borderWidth: 0, backgroundColor: colors.card }} />
    </View>
    {matchingCounterparties.length > 0 && <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false}
      style={{ marginBottom: 12 }}>
      {matchingCounterparties.map((name) => <PersonChip tinted key={payeeDisplayKey(name)} label={toTitleCase(name)}
        active={counterpartyKey === payeeDisplayKey(name)} colors={colors} onPress={() => {
          setCounterparty(name.trim()); setSearchingCounterparty(false); Keyboard.dismiss(); if (formError) setFormError('');
        }} />)}
    </ScrollView>}
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <View style={{ flex: 1 }}><DateField purple record value={txDate} colors={colors} title="Transaction date" onChange={(v) => { setTxDate(v); setDateTouched(true); if (formError) setFormError(''); }} /></View>
      <View style={{ flex: 1 }}><TimeField purple value={txTime} colors={colors} title="Transaction time" onChange={(v) => { setTxTime(v); setTimeTouched(true); }} /></View>
    </View>
    <RecordCategoryPicker names={formCategories} categories={catViews.filter((item) => item.type === direction)} value={category} colors={colors}
      onChange={(value) => { setCategory(value); setCategoryTouched(true); }} />
    <SectionLabel colors={colors}>{direction === 'income' ? 'Deposited to' : 'Paid from'}</SectionLabel>
    <AccountPicker purple cashHelper scope={scope} value={txAccount} onChange={setTxAccount} colors={colors} noneLabel="Cash or other" />
    {direction === 'expense' && <SplitSection split={split} totalPaise={manualPaise} colors={colors} />}
    <AttachmentSection purple draft={attachDraft} onChange={setAttachDraft} colors={colors} signedIn={!!session} receipt={{
      session, categories: catViews,
      current: { direction, merchant: counterparty, amount, date: txDate, time: txTime, category,
        // Defaults (today, the first category) are fallbacks, not entries: only what the person set can conflict.
        entered: { merchant: true, amount: true, date: dateTouched, time: timeTouched, category: categoryTouched } },
      // The person reviewed and confirmed these in the receipt sheet; they become the form's values (still editable here).
      onApply: (r) => {
        setDirection(r.direction); setAmount(r.amount); setCounterparty(r.merchant); setSearchingCounterparty(false);
        const list = categoriesFor(r.direction);
        setCategory(list.find((n) => n.toLowerCase() === r.category.toLowerCase()) ?? list[0]);
        setTxDate(r.date); setTxTime(r.time); setDateTouched(true); setTimeTouched(true); setCategoryTouched(true);
        setReceiptRef(r.referenceId); setReceiptNote(r.note); setFormError('');
      },
    }} />
  </Sheet>
  <TransactionSheet key={openTx?.id ?? 'none'} tx={openTx} initialMode={openTxMode} onRetry={retrySync} session={session} categories={catViews} colors={colors} onClose={() => setOpenTx(null)} onChanged={() => void reloadData()} />
  <SettingsPage visible={showSettings} editNameOnOpen={editProfileName} onClose={() => { setEditProfileName(false); setShowSettings(false); }} colors={colors} mode={mode} setMode={setMode} scope={scope} currency={currency} setCurrency={setCurrency}
    name={shownName} onSaveName={saveName} photoUri={photoUri} onPhotoChange={setPhotoUri}
    sync={{ signedIn: !!session, online, ...profileStats(transactions) }}
    onSyncNow={async () => { if (!session) return { pushed: 0, errors: [] }; const r = await syncPendingTransactions(session); await reloadData(); return r; }}
    onSignIn={() => { setEditProfileName(false); setShowSettings(false); openAuth('signin'); }} />
  <PrivacyPage visible={showPrivacy && !!session} onClose={() => setShowPrivacy(false)} colors={colors}
    deleteSection={session ? <LocalDataSection userId={session.user.id} colors={colors} onDeleted={() => { void refreshPaymentAlarms(scope); setDataTick(n => n + 1); setTransactions([]); setSmsStatusTick((n) => n + 1); }} /> : null}
    smsSection={session ? <SmsStagingStatusSection userId={session.user.id} colors={colors} refreshKey={smsStatusTick} /> : null} />
  <CategoryManager visible={showCats} scope={scope} colors={colors} onClose={() => setShowCats(false)} onChanged={() => void reloadData()} />
  <MerchantNamesManager visible={showAliases} userId={scope} colors={colors} onClose={() => setShowAliases(false)}
    onChanged={() => { void reloadData(); if (session) void syncPendingTransactions(session).catch(() => undefined); }} />
  </SafeAreaView>;
}

function HomeScreen({ scheduleRequest, scope, onOpen, categories, onRetrySync, transactions, cashFlow, health, onReview, colors, dark, onAddExpense, onViewAll, onAnalytics, onTransactions, onQuickAccess, dataTick, onSplitDues, onPayables, onAccounts, onGallery }: { scheduleRequest: number; categories: CategoryView[]; onRetrySync: (tx: TransactionEntity) => void; dataTick: number; onSplitDues: () => void; onPayables: (itemId?: string) => void; onAccounts: () => void; onGallery: () => void; scope: string | null; onOpen: (tx: TransactionEntity) => void; transactions: Transaction[]; cashFlow: CashFlowSummary; health: LedgerHealth; onReview: () => void; colors: Colors; dark: boolean; onAddExpense: () => void; onViewAll: () => void; onAnalytics: () => void; onTransactions: (type: 'all' | 'income' | 'expense') => void; onQuickAccess: (id: QuickAccessId) => void }) {
  // Stable callbacks: the memoised sections below then skip re-rendering when Home is shown again (fast tab switches).
  const catOf = useMemo(() => new Map(categories.map((c) => [c.name.toLowerCase(), c])), [categories]);
  const onIncome = useStableCallback(() => onTransactions('income'));
  const onExpenses = useStableCallback(() => onTransactions('expense'));
  const onReviewStable = useStableCallback(onReview);
  const onQuickAccessStable = useStableCallback(onQuickAccess);
  const onInvestments = useStableCallback(() => onQuickAccess('investments'));
  const dues = useSplitDues(scope, dataTick);
  const payableDues = usePayables(scope, dataTick);
  const onSeePayables = useStableCallback(() => onPayables());
  const onOpenPayable = useStableCallback((id: string) => onPayables(id));
  const accounts = useAccountsTotal(scope, dataTick);
  const onAccountsStable = useStableCallback(onAccounts);
  const onGalleryStable = useStableCallback(onGallery);
  return <>
    <RecordedBalanceCard balancePaise={cashFlow.balancePaise} accounts={accounts} onOpenAccounts={onAccountsStable} colors={colors} dark={dark} />
    <MonthlySummary cashFlow={cashFlow} colors={colors} onIncome={onIncome} onExpenses={onExpenses} owedBackPaise={dues.totals.owed} onOwedBack={onSplitDues} onInvestments={onInvestments} />
    <NeedsReviewBanner paise={health.monthUnverifiedExpensePaise} onReview={onReviewStable} />
    <QuickAccessSection colors={colors} onAction={onQuickAccessStable}>
      <ScheduledPayments key={scope ?? 'guest'} colors={colors} scope={scope} categories={categories} accounts={accounts?.list}
        manage={onInvestments} request={scheduleRequest} />
      <RoundShortcut label="Gallery" icon={Images} color={palette.info} colors={colors} onPress={onGalleryStable} />
    </QuickAccessSection>
    <SectionHeader title="Spending overview" action="Analytics" onPress={onAnalytics} colors={colors} />
    <SpendingOverview scope={scope} refreshKey={transactions} colors={colors} />
    <SectionHeader title="Recent transactions" action="See all" onPress={onViewAll} colors={colors} />
    {transactions.length ? <View style={{ backgroundColor: colors.card, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, paddingHorizontal: 14, overflow: 'hidden' }}>
      {transactions.slice(0, 5).map((item, i, arr) => { const cat = catOf.get(item.category.toLowerCase());
        return <TransactionEntityRow key={item.id} tx={item} variant="compact" divider={i < arr.length - 1} colors={colors} categoryColor={cat?.color ?? colors.muted} categoryIcon={cat?.icon} onOpen={onOpen} onRetry={onRetrySync} />; })}
    </View> : <EmptyState colors={colors} onAdd={onAddExpense} />}
    <SplitDuesCard dues={dues} colors={colors} onOpen={onSplitDues} />
    <YoullPayCard card={payableDues} colors={colors} onSeeAll={onSeePayables} onOpen={onOpenPayable} />
  </>;
}

function TransactionsScreen({ transactions, categories = DEFAULT_CATEGORIES, colors, onAdd }: { transactions: Transaction[]; categories?: string[]; colors: Colors; onAdd: () => void }) {
  const [query, setQuery] = useState(''); const [filter, setFilter] = useState<'all' | Direction>('all'); const [categoryFilter, setCategoryFilter] = useState('All categories');
  const filtered = transactions.filter((item) => (filter === 'all' || item.direction === filter) && (categoryFilter === 'All categories' || item.category === categoryFilter) && `${item.counterparty} ${item.category}`.toLowerCase().includes(query.toLowerCase()));
  return <><View style={[styles.searchBox, { backgroundColor: colors.card, borderColor: colors.border }]}><Search color={colors.muted} size={18} /><TextInput value={query} onChangeText={setQuery} placeholder="Search transactions" placeholderTextColor={colors.muted} style={[styles.searchInput, { color: colors.text }]} /></View><View style={styles.filterRow}>{(['all', 'income', 'expense'] as const).map((item) => <Pressable key={item} onPress={() => setFilter(item)} style={[styles.filterChip, filter === item && styles.filterChipActive]}><Text style={[styles.filterChipText, { color: filter === item ? palette.accentText : colors.muted }]}>{item === 'all' ? 'All' : item === 'income' ? 'Income' : 'Expenses'}</Text></Pressable>)}</View><ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.categoryScroll}>{['All categories', ...new Set(categories)].map((item) => <Pressable key={item} onPress={() => setCategoryFilter(item)} style={[styles.chip, categoryFilter === item && styles.chipActive]}><Text style={[styles.chipText, { color: categoryFilter === item ? palette.accentText : colors.muted }]}>{item}</Text></Pressable>)}</ScrollView><SectionHeader title={`${filtered.length} transactions`} action="Add" onPress={onAdd} colors={colors} />{filtered.length ? filtered.map((item) => <TransactionRow key={item.id} item={item} colors={colors} />) : <EmptyState colors={colors} onAdd={onAdd} />}</>;
}

function AnalyticsScreen({ transactions, categories = DEFAULT_CATEGORIES, totals, colors }: { transactions: Transaction[]; categories?: string[]; totals: { income: number; expense: number }; colors: Colors }) {
  const categoryTotals = categories.map((name) => ({ name, value: transactions.filter((item) => item.category === name && item.direction === 'expense').reduce((sum, item) => sum + item.amount, 0) })).filter((item) => item.value > 0);
  const max = Math.max(1, ...categoryTotals.map((item) => item.value));
  return <><View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}><Text style={[styles.cardTitle, { color: colors.text }]}>Income vs expenses</Text><View style={styles.chart}><View style={[styles.chartBar, { height: Math.max(12, Math.min(140, totals.income / 10)), backgroundColor: palette.emerald }]} /><View style={[styles.chartBar, { height: Math.max(12, Math.min(140, totals.expense / 10)), backgroundColor: palette.danger }]} /></View><View style={styles.legend}><Text style={[styles.caption, { color: colors.muted }]}>Income {money(totals.income)}</Text><Text style={[styles.caption, { color: colors.muted }]}>Expenses {money(totals.expense)}</Text></View></View><SectionHeader title="Category spending" colors={colors} />{categoryTotals.length ? categoryTotals.map((item) => <View key={item.name} style={styles.budgetRow}><View style={styles.rowBody}><Text style={[styles.rowTitle, { color: colors.text }]}>{item.name}</Text><View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${item.value / max * 100}%`, backgroundColor: palette.emerald }]} /></View></View><Text style={[styles.rowAmount, { color: colors.text }]}>{money(item.value)}</Text></View>) : <EmptyState colors={colors} onAdd={() => {}} />}</>;
}

function BudgetsScreen({ colors, onAdd }: { colors: Colors; onAdd: () => void }) { return <><View style={[styles.card, { backgroundColor: palette.navy, borderColor: palette.navy }]}><Target color={palette.emerald} size={28} /><Text style={styles.heroTitle}>Plan your month with intention</Text><Text style={styles.heroHint}>Create category budgets and savings goals from your real spending.</Text><Pressable style={styles.outlineButton} onPress={onAdd}><Text style={styles.outlineButtonText}>Create a budget</Text></Pressable></View><SectionHeader title="Budget utilization" colors={colors} /><View style={[styles.emptyCard, { backgroundColor: colors.card, borderColor: colors.border }]}><PiggyBank color={palette.emerald} size={28} /><Text style={[styles.emptyTitle, { color: colors.text }]}>No budgets yet</Text><Text style={[styles.caption, { color: colors.muted }]}>Your budget progress will appear here after you set a monthly allocation.</Text></View><SectionHeader title="Savings goals" colors={colors} /><View style={[styles.emptyCard, { backgroundColor: colors.card, borderColor: colors.border }]}><Text style={[styles.emptyTitle, { color: colors.text }]}>No savings goals yet</Text><Text style={[styles.caption, { color: colors.muted }]}>Set a goal to make your next milestone visible.</Text></View></>; }

function PeopleScreen({ contacts, colors, onAdd }: { contacts: Contact[]; colors: Colors; onAdd: () => void }) { return <><Text style={[styles.subtitle, { color: colors.muted }]}>Track money received, money paid, and your recorded history with each person.</Text>{contacts.length ? contacts.map((contact) => <View key={contact.name} style={[styles.personRow, { borderBottomColor: colors.border }]}><View style={styles.personAvatar}><Text style={styles.personInitial}>{contact.name.charAt(0).toUpperCase()}</Text></View><View style={styles.rowBody}><Text style={[styles.rowTitle, { color: colors.text }]}>{toTitleCase(contact.name)}</Text><Text style={[styles.caption, { color: colors.muted }]}>{contact.count} transaction{contact.count === 1 ? '' : 's'} · Received {money(contact.received)}</Text></View><Text style={[styles.rowAmount, { color: palette.expenseText }]}>{money(contact.paid)}</Text></View>) : <EmptyState colors={colors} onAdd={onAdd} />}</>; }


type Colors = import('./src/ui/common').Colors; // one Colors type for the whole app (src/ui/common)
function SettingRow({ icon, title, value, colors, onPress }: { icon: React.ReactNode; title: string; value: string; colors: Colors; onPress?: () => void }) { return <Pressable disabled={!onPress} onPress={onPress} accessibilityRole={onPress ? 'button' : undefined} style={[styles.settingRow, { borderBottomColor: colors.border }]}><View style={styles.settingIcon}>{icon}</View><View style={styles.rowBody}><Text style={[styles.rowTitle, { color: colors.text }]}>{title}</Text><Text style={[styles.caption, { color: colors.muted }]}>{value}</Text></View><ChevronRight color={colors.muted} size={18} /></Pressable>; }
function Metric({ label, value, color, icon }: { label: string; value: string; color: string; icon: React.ReactNode }) { return <View style={styles.metric}><View style={styles.metricLabelRow}><View style={[styles.metricIcon, { backgroundColor: `${color}26` }]}>{icon}</View><Text style={[styles.heroLabel, styles.metricLabel]}>{label}</Text></View><Text style={[styles.metricValue, { color }]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text></View>; }
function ActionButton({ icon, tint, label, hint, onPress, colors }: { icon: React.ReactNode; tint: string; label: string; hint: string; onPress: () => void; colors: Colors }) {
  return <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} android_ripple={{ color: `${tint}22` }}
    style={({ pressed }) => [styles.actionButton, { backgroundColor: colors.card, borderColor: pressed ? tint : colors.border, transform: [{ scale: pressed ? 0.97 : 1 }] }]}>
    <View style={[styles.actionIcon, { backgroundColor: `${tint}1F` }]}>{icon}</View>
    <View style={styles.rowBody}><Text style={[styles.actionLabel, { color: colors.text }]}>{label}</Text><Text style={[styles.actionHint, { color: colors.muted }]} numberOfLines={1}>{hint}</Text></View>
  </Pressable>;
}
function SectionHeader({ title, action, onPress, colors }: { title: string; action?: string; onPress?: () => void; colors: Colors }) { return <View style={styles.sectionHeader}><Text style={{ fontSize: 16, fontWeight: '500', color: colors.text }}>{title}</Text>{action && <Pressable onPress={onPress} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }}><Text style={{ fontSize: 13, fontWeight: '500', color: palette.report }}>{action}</Text></Pressable>}</View>; }
function detectedLabel(via?: string[]): string {
  const sms = via?.includes('sms');
  const tc = via?.includes('truecaller_notification');
  if (sms && tc) return 'SMS + Truecaller detected';
  if (tc) return 'Truecaller detected';
  return 'SMS detected';
}
function TransactionRow({ item, colors, last }: { item: Transaction; colors: Colors; last?: boolean }) { const incoming = item.direction === 'income'; return <View style={[styles.transactionRow, { borderBottomColor: colors.border }, last && { borderBottomWidth: 0 }]}><View style={[styles.transactionIcon, { backgroundColor: incoming ? tint(palette.emerald) : tint(palette.danger) }]}>{incoming ? <ArrowDownLeft color={palette.emerald} size={18} /> : <ArrowUpRight color={palette.danger} size={18} />}</View><View style={styles.rowBody}><Text style={[styles.rowTitle, { color: colors.text }]}>{toTitleCase(item.counterparty)}</Text><Text style={[styles.caption, { color: colors.muted }]}>{item.category} · {new Date(item.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</Text><Text style={[styles.sourceLabel, { color: item.source === 'sms' ? palette.accentText : colors.muted }]}>{item.source === 'sms' ? detectedLabel(item.detected_via) : 'Manual'}</Text></View><Text style={[styles.rowAmount, { color: incoming ? palette.accentText : palette.expenseText }]}>{incoming ? '+' : '-'}{money(item.amount)}</Text></View>; }
function EmptyState({ colors, onAdd }: { colors: Colors; onAdd: () => void }) { return <View style={[styles.emptyCard, { backgroundColor: colors.card, borderColor: colors.border }]}><WalletCards color={palette.emerald} size={26} /><Text style={[styles.emptyTitle, { color: colors.text }]}>No transactions yet</Text><Text style={[styles.caption, { color: colors.muted }]}>Add your first income or expense to start understanding your cash flow.</Text><Pressable onPress={onAdd}><Text style={styles.link}>Add transaction</Text></Pressable></View>; }
/** Tab content transition. */
const TAB_ENTER = { ms: MOTION.base, offsetDp: 10 } as const;

function AuthLoading({ colors }: { colors: Colors }) { return <View style={{ flex: 1, backgroundColor: colors.canvas }} />; } // plain canvas under the splash: no second logo screen
type AuthProps = {
  onGuest: (name: string) => Promise<void>;
  welcomeDark: boolean;
  screen: 'welcome' | 'signup' | 'signin' | 'forgot' | 'guestName';
  setScreen: (screen: AuthProps['screen']) => void;
  fullName: string; setFullName: (value: string) => void;
  email: string; setEmail: (value: string) => void;
  password: string; setPassword: (value: string) => void;
  confirmPassword: string; setConfirmPassword: (value: string) => void;
  showPassword: boolean; setShowPassword: (value: boolean) => void;
  termsAccepted: boolean; setTermsAccepted: (value: boolean) => void;
  busy: boolean; error: string; notice: string; colors: Colors;
  onSubmit: (screen: 'signup' | 'signin') => Promise<void>;
  onForgot: () => Promise<void>;
  google: {
    busy: boolean; error: string; pending: Pick<GooglePending, 'kind' | 'email'> | null;
    name: string; setName: (value: string) => void;
    terms: boolean; setTerms: (value: boolean) => void;
    onStart: () => void; onSubmit: () => void; onCancel: () => void; clearError: () => void;
  };
};

function AuthScreens(props: AuthProps) {
  const { busy, colors, google } = props;
  const signup = props.screen === 'signup';
  const forgot = props.screen === 'forgot';
  const pending = google.pending;
  const link = pending?.kind === 'link';
  const dark = colors.canvas === palette.darkCanvas;
  if (props.screen === 'welcome') {
    return <WelcomeScreen dark={props.welcomeDark} onGetStarted={() => props.setScreen('signup')}
      onSignIn={() => props.setScreen('signin')} onGuest={() => props.setScreen('guestName')} />;
  }
  if (props.screen === 'guestName') {
    return <WelcomeName dark={dark} onContinue={props.onGuest} onBack={() => props.setScreen('welcome')} />;
  }

  const passwordField = (confirm = false) => (
    <PasswordField label={confirm ? 'Confirm password' : 'Password'} value={confirm ? props.confirmPassword : props.password}
      onChangeText={value => { (confirm ? props.setConfirmPassword : props.setPassword)(value); google.clearError(); }}
      visible={props.showPassword} toggle={() => props.setShowPassword(!props.showPassword)} colors={colors}
      disabled={busy} autoFocus={link} />
  );
  const terms = pending ? google.terms : props.termsAccepted;
  const onTerms = pending ? google.setTerms : props.setTermsAccepted;
  const termsRow = <Pressable disabled={busy} accessibilityRole="checkbox" accessibilityState={{ checked: terms, disabled: busy }}
    style={styles.termsRow} onPress={() => { onTerms(!terms); google.clearError(); }}>
    <View style={[styles.checkbox, terms && styles.checkboxActive]}>{terms && <Text>✓</Text>}</View>
    <Text style={[styles.caption, { color: colors.muted }]}>I accept the terms and privacy policy.</Text>
  </Pressable>;
  const title = link ? 'Link your Google account' : pending || signup ? 'Create your account' : forgot ? 'Reset your password' : 'Welcome back';
  const subtitle = link ? 'An account with this email already exists. Sign in with your password once to link Google.'
    : pending ? 'Confirm your name and accept the terms to continue.'
    : signup ? 'Start building a clearer view of your finances.' : 'Sign in to continue managing your money.';

  return <SafeAreaView style={[styles.safe, { backgroundColor: colors.canvas }]}>
    <StatusBar style={dark ? 'light' : 'dark'} />
    <KeyboardAvoidingView style={styles.safe} behavior="padding">
      <ScrollView contentContainerStyle={[styles.formScreen, { paddingBottom: 160 }]}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <Pressable disabled={busy} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }}
          onPress={() => pending ? google.onCancel() : props.setScreen(forgot ? 'signin' : 'welcome')}>
          <Text style={styles.link}>‹ Back</Text>
        </Pressable>
        <View style={{ marginTop: 14 }}><VelnoraLogo size={64} /></View>
        <Text style={[styles.brand, { marginTop: 10 }]}>VELNORA</Text>
        <Text style={[styles.authTitle, { color: colors.text }]}>{title}</Text>
        <Text style={[styles.subtitle, { color: colors.muted }]}>{subtitle}</Text>

        {googleSignInEnabled && !pending && !forgot && <>
          <GoogleAuthButton dark={dark} busy={google.busy} disabled={busy} onPress={google.onStart} />
          {google.error ? <Text accessibilityLiveRegion="polite" style={styles.errorText}>{google.error}</Text> : null}
          <View style={googleAuthStyles.divider}>
            <View style={[googleAuthStyles.rule, { backgroundColor: colors.border }]} />
            <Text style={[styles.caption, { color: colors.muted, textAlign: 'center', flexShrink: 1 }]}>or continue with email</Text>
            <View style={[googleAuthStyles.rule, { backgroundColor: colors.border }]} />
          </View>
        </>}

        <View style={google.busy ? { opacity: 0.5 } : undefined}>
          {pending?.kind === 'registration' || (signup && !pending) ?
            <AuthField label="Full name" value={pending ? google.name : props.fullName}
              onChangeText={pending ? google.setName : props.setFullName} placeholder="Your name" colors={colors}
              disabled={busy} maxLength={pending ? 120 : undefined}
              icon={<UserRound color={colors.muted} size={17} />} /> : null}
          <AuthField label="Email" value={pending?.email ?? props.email} placeholder="you@example.com" colors={colors}
            onChangeText={value => { props.setEmail(value); google.clearError(); }}
            disabled={busy || !!pending} email icon={<Mail color={colors.muted} size={17} />} />
          {(link || (!pending && !forgot)) && passwordField()}
          {signup && !pending && passwordField(true)}
          {(signup && !pending) || pending?.kind === 'registration' ? termsRow : null}
          {pending && google.error ? <Text accessibilityLiveRegion="polite" style={styles.errorText}>{google.error}</Text> : null}
          {!pending && props.error ? <Text style={styles.errorText}>{props.error}</Text> : null}
          {!pending && props.notice ? <Text style={styles.noticeText}>{props.notice}</Text> : null}
          {!pending && !signup && !forgot && <Pressable disabled={busy} onPress={() => props.setScreen('forgot')}
            style={{ alignSelf: 'flex-end', minHeight: 44, justifyContent: 'center' }}>
            <Text style={styles.link}>Forgot password?</Text>
          </Pressable>}
          <Pressable disabled={busy} accessibilityRole="button" accessibilityState={{ busy, disabled: busy }}
            style={styles.primaryButton} onPress={() => pending ? google.onSubmit() : forgot ? props.onForgot() : props.onSubmit(signup ? 'signup' : 'signin')}>
            <Text style={styles.primaryButtonText}>
              {busy && (!google.busy || pending) ? 'Please wait…' : link ? 'Sign in and link Google'
                : pending || signup ? 'Create account' : forgot ? 'Check reset options' : 'Sign in'}
            </Text>
          </Pressable>
        </View>
        {pending ? <Pressable disabled={busy} accessibilityRole="button" style={googleAuthStyles.footer} onPress={google.onCancel}>
          <Text style={styles.link}>Cancel</Text>
        </Pressable> : !forgot && <Pressable disabled={busy} style={googleAuthStyles.footer} onPress={() => props.setScreen(signup ? 'signin' : 'signup')}>
          <Text style={[styles.caption, { color: colors.muted, textAlign: 'center' }]}>
            {signup ? 'Already have an account? ' : 'New to Velnora? '}
            <Text style={styles.link}>{signup ? 'Sign in' : 'Create account'}</Text>
          </Text>
        </Pressable>}
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}

const googleAuthStyles = StyleSheet.create({
  button: { borderWidth: 1, borderRadius: 999, minHeight: 52, paddingHorizontal: 16, paddingVertical: 10, marginTop: 14,
    flexDirection: 'row', gap: 12, alignItems: 'center', justifyContent: 'center' },
  divider: { flexDirection: 'row', gap: 12, alignItems: 'center', marginTop: 18 },
  rule: { flex: 1, height: StyleSheet.hairlineWidth },
  footer: { minHeight: 44, justifyContent: 'center', alignItems: 'center', marginTop: 12 },
});

function GoogleAuthButton({ busy, dark, disabled, onPress }: { busy: boolean; dark: boolean; disabled: boolean; onPress: () => void }) {
  const foreground = dark ? '#E3E3E3' : '#1F1F1F';
  return <Pressable accessibilityRole="button" accessibilityLabel={busy ? 'Signing in with Google' : 'Continue with Google'}
    accessibilityState={{ busy, disabled }} disabled={disabled} onPress={onPress}
    style={[googleAuthStyles.button, { backgroundColor: dark ? '#131314' : '#FFFFFF', borderColor: dark ? '#8E918F' : '#747775',
      opacity: disabled && !busy ? 0.5 : 1 }]}>
    {busy ? <ActivityIndicator color={palette.accentText} size={18} /> :
      <Image source={require('./assets/google-g.png')} style={{ width: 20, height: 20 }} resizeMode="contain" />}
    <Text style={{ color: foreground, fontSize: 15, fontWeight: '500', flexShrink: 1 }}>{busy ? 'Signing in…' : 'Continue with Google'}</Text>
  </Pressable>;
}

function AuthField({ label, value, onChangeText, placeholder, icon, colors, disabled, email, maxLength }: {
  label: string; value: string; onChangeText: (value: string) => void; placeholder: string;
  icon: React.ReactNode; colors: Colors; disabled?: boolean; email?: boolean; maxLength?: number;
}) {
  return <View style={styles.authField}>
    <Text style={[styles.label, { color: colors.muted }]}>{label}</Text>
    <View style={[styles.authInputWrap, { backgroundColor: colors.card, borderColor: colors.border }]}>
      {icon}
      <TextInput accessibilityLabel={label} value={value} onChangeText={onChangeText} placeholder={placeholder}
        placeholderTextColor={colors.muted} style={[styles.inputBare, { color: colors.text }]} editable={!disabled}
        maxLength={maxLength} autoCapitalize="none" autoCorrect={!email} keyboardType={email ? 'email-address' : 'default'}
        autoComplete={email ? 'email' : undefined} />
    </View>
  </View>;
}

function PasswordField({ label, value, onChangeText, visible, toggle, colors, disabled, autoFocus }: {
  label: string; value: string; onChangeText: (value: string) => void; visible: boolean;
  toggle: () => void; colors: Colors; disabled?: boolean; autoFocus?: boolean;
}) {
  return <View style={styles.authField}>
    <Text style={[styles.label, { color: colors.muted }]}>{label}</Text>
    <View style={[styles.authInputWrap, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <LockKeyhole color={colors.muted} size={17} />
      <TextInput accessibilityLabel={label} value={value} onChangeText={onChangeText} placeholder="8+ characters"
        placeholderTextColor={colors.muted} secureTextEntry={!visible} style={[styles.inputBare, { color: colors.text }]}
        autoCapitalize="none" autoCorrect={false} editable={!disabled} autoFocus={autoFocus}
        autoComplete={autoFocus ? 'current-password' : undefined} />
      <Pressable disabled={disabled} accessibilityRole="button" accessibilityLabel={visible ? 'Hide password' : 'Show password'}
        onPress={toggle} style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
        {visible ? <EyeOff color={colors.muted} size={18} /> : <Eye color={colors.muted} size={18} />}
      </Pressable>
    </View>
  </View>;
}

const buildStyles = () => StyleSheet.create({
  safe: { flex: 1 }, shell: { flex: 1 }, content: { padding: 20, paddingBottom: 150 }, header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }, overline: { ...type.overline }, title: { ...type.display, marginTop: 6 }, iconButton: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', borderWidth: 1 }, avatarText: { ...type.bodyStrong }, heroCard: { borderRadius: radius.xl, padding: 22, marginBottom: 12, overflow: 'hidden', backgroundColor: palette.heroEnd }, flowRow: { flexDirection: 'row', gap: 12 }, flowCard: { flex: 1, minWidth: 0, borderRadius: radius.lg, borderWidth: 1, padding: 14 }, flowCardHead: { flexDirection: 'row', alignItems: 'center', gap: 8 }, flowIcon: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' }, flowCardLabel: { ...type.caption, flex: 1 }, flowCardValue: { ...type.amountMd, marginTop: 10 }, listCard: { borderRadius: radius.lg, borderWidth: 1, paddingHorizontal: 14, overflow: 'hidden' }, homeHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 20 }, headerAvatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }, headerText: { flex: 1, minWidth: 0 }, homeGreeting: { ...type.cardTitle, marginTop: 2 }, headerBtn: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, alignItems: 'center', justifyContent: 'center' }, badge: { position: 'absolute', top: -3, right: -3, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: palette.dangerDeep, alignItems: 'center', justifyContent: 'center' }, badgeText: { color: '#FFFFFF', fontSize: 11, lineHeight: 14, fontWeight: '700' }, heroLabel: { ...type.label, color: palette.onNavyMuted }, heroValue: { ...type.amountHero, color: palette.onNavy, marginTop: 8 }, heroHint: { ...type.caption, color: palette.onNavySoft, marginTop: 8 }, heroTitle: { ...type.heading, color: palette.onNavy, marginTop: 14 }, metricRow: { flexDirection: 'row', alignItems: 'stretch', borderTopWidth: 1, borderTopColor: palette.navyBorder, marginTop: 20, paddingTop: 16 }, metric: { flex: 1, minWidth: 0 }, metricDivider: { width: 1, backgroundColor: palette.navyBorder, marginHorizontal: 14 }, metricLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6 }, metricLabel: { flex: 1, flexShrink: 1 }, metricIcon: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' }, metricValue: { ...type.amountMd, marginTop: 8 }, sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 24, marginBottom: 12, minHeight: 28 }, sectionTitle: { ...type.section }, link: { ...type.link, color: palette.accentText, paddingVertical: 6 }, actionRow: { flexDirection: 'row', gap: 12 }, actionButton: { flex: 1, minHeight: 76, borderRadius: radius.lg, borderWidth: 1, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12, overflow: 'hidden' }, actionIcon: { width: 44, height: 44, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' }, actionLabel: { ...type.bodyStrong }, actionHint: { ...type.caption, marginTop: 3 }, card: { borderRadius: radius.lg, borderWidth: 1, padding: 18 }, cardTitle: { ...type.cardTitle }, flowValue: { ...type.amountLg, marginTop: 8 }, flowHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }, flowMonth: { ...type.captionStrong }, flowSplit: { flexDirection: 'row', gap: 16, marginTop: 12 }, flowItem: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }, flowDot: { width: 8, height: 8, borderRadius: 4 }, flowItemLabel: { ...type.caption }, flowItemValue: { ...type.amountSm, marginLeft: 'auto' }, progressTrack: { height: 8, borderRadius: 4, backgroundColor: palette.border, overflow: 'hidden', marginTop: 14 }, progressFill: { height: '100%', borderRadius: 4 }, caption: { ...type.caption, marginTop: 7 }, transactionRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, borderBottomWidth: 1 }, transactionIcon: { width: 44, height: 44, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', marginRight: 12 }, rowBody: { flex: 1 }, rowTitle: { ...type.cardTitle }, rowAmount: { ...type.amountSm }, sourceLabel: { ...type.label, marginTop: 3, textTransform: 'uppercase' }, searchBox: { minHeight: 48, borderRadius: 14, borderWidth: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, gap: 9 }, searchInput: { ...type.body, flex: 1 }, filterRow: { flexDirection: 'row', gap: 8, marginTop: 14 }, filterChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: isDarkScheme() ? palette.darkElevated : palette.canvas2 }, filterChipActive: { backgroundColor: palette.emeraldSoft }, filterChipText: { ...type.chip }, categoryScroll: { marginTop: 10 }, chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18, marginRight: 7, backgroundColor: isDarkScheme() ? palette.darkElevated : palette.canvas2 }, chipActive: { backgroundColor: palette.emeraldSoft }, chipText: { ...type.chip }, chart: { height: 160, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center', gap: 18, paddingTop: 16 }, chartBar: { width: 46, borderRadius: 10 }, legend: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 12 }, budgetRow: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 15 }, emptyCard: { borderRadius: 18, borderWidth: 1, padding: 20, alignItems: 'flex-start', gap: 7 }, emptyTitle: { ...type.cardTitle }, personRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 13, borderBottomWidth: 1 }, personAvatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: palette.emeraldSoft, alignItems: 'center', justifyContent: 'center', marginRight: 12 }, personInitial: { ...type.cardTitle, color: palette.accentText }, profileCard: { borderRadius: 20, borderWidth: 1, alignItems: 'center', padding: 22 }, profileAvatar: { width: 64, height: 64, borderRadius: 32, backgroundColor: palette.emeraldSoft, alignItems: 'center', justifyContent: 'center' }, profileInitial: { color: palette.accentText, fontSize: 26, fontWeight: '700' }, profileName: { ...type.heading, marginTop: 12 }, settingRow: { minHeight: 66, flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, gap: 12 }, settingIcon: { width: 34, height: 34, borderRadius: 11, backgroundColor: palette.emeraldSoft, alignItems: 'center', justifyContent: 'center' }, logoutButton: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 20 }, fab: { position: 'absolute', right: 20, width: floatingControls.fabSize, height: floatingControls.fabSize, borderRadius: floatingControls.fabSize / 2, ...elevation.fab, alignItems: 'center', justifyContent: 'center' }, modalBackdrop: { flex: 1, backgroundColor: '#00000066', justifyContent: 'flex-end' }, modal: { borderTopLeftRadius: 26, borderTopRightRadius: 26, padding: 22, paddingBottom: 34 }, modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }, modalTitle: { ...type.heading }, label: { ...type.label, marginTop: 15, marginBottom: 7 }, segment: { flexDirection: 'row', gap: 10 }, segmentItem: { flex: 1, minHeight: 45, borderRadius: 12, backgroundColor: isDarkScheme() ? palette.darkElevated : palette.canvas2, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 }, segmentActive: { backgroundColor: palette.emeraldSoft }, segmentText: { ...type.link }, input: { ...type.body, minHeight: 48, borderWidth: 1, borderRadius: 12, paddingHorizontal: 13 }, amountBox: { minHeight: 60, borderRadius: 14, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, gap: 8 }, amountSymbol: { ...type.amountLg }, amountInput: { ...type.amountInput, flex: 1, paddingVertical: 8 }, scanLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 18, paddingVertical: 12, borderRadius: 13, borderWidth: 1, borderStyle: 'dashed' }, primaryButton: { minHeight: 52, borderRadius: 14, backgroundColor: palette.emerald, alignItems: 'center', justifyContent: 'center', marginTop: 22 }, primaryButtonText: { ...type.button, color: readableOn(palette.emerald) }, outlineButton: { alignSelf: 'flex-start', paddingHorizontal: 15, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: palette.emerald, marginTop: 18 }, outlineButtonText: { ...type.button, color: palette.accentText }, loading: { flex: 1, alignItems: 'center', justifyContent: 'center' }, brand: { color: palette.accentText, fontSize: 13, fontWeight: '700', letterSpacing: 3 }, welcome: { flexGrow: 1, justifyContent: 'center', padding: 26 }, logoMark: { width: 62, height: 62, borderRadius: 20, backgroundColor: palette.navyBorder, alignItems: 'center', justifyContent: 'center', marginBottom: 20 }, welcomeTitle: { color: '#FFFFFF', fontSize: 40, lineHeight: 46, fontWeight: '700', marginTop: 30 }, welcomeDescription: { color: palette.onNavySoft, fontSize: 17, lineHeight: 25, marginTop: 18 }, productDescriptor: { color: palette.accentText, fontSize: 12, fontWeight: '700', marginTop: 22 }, secondaryButton: { minHeight: 52, borderRadius: 13, borderWidth: 1, borderColor: palette.navyBorder, alignItems: 'center', justifyContent: 'center', marginTop: 12 }, secondaryButtonText: { ...type.button, color: '#FFFFFF' }, formScreen: { padding: 24, paddingBottom: 50 }, authTitle: { ...type.title, marginTop: 18 }, subtitle: { ...type.body, marginBottom: 12 }, authField: { marginTop: 17 }, authInputWrap: { minHeight: 50, borderRadius: 12, borderWidth: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 13, gap: 9 }, inputBare: { ...type.body, flex: 1, paddingVertical: 12 }, termsRow: { flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 18 }, checkbox: { width: 21, height: 21, borderRadius: 6, borderWidth: 1, borderColor: palette.muted, alignItems: 'center', justifyContent: 'center' }, checkboxActive: { backgroundColor: palette.emerald, borderColor: palette.emerald }, errorText: { ...type.caption, color: palette.expenseText, marginTop: 15 }, noticeText: { ...type.caption, color: palette.warning, marginTop: 15 },
});

let styles = buildStyles();
let stylesScheme: string | undefined;
