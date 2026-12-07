import './src/services/diagnosticsStorage'; // first: starts the diagnostics log for the app and the background tasks
import { registerRootComponent } from 'expo';
import { AppRegistry } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

import App from './App';
import { getNativeInvestAlarms } from './sms';
import { currencyStorageKey } from './theme';
import { getServiceDb } from './src/services/transactionService';
import { installInvestmentAlarmSync } from './src/investments/alarmMirror';
import { CAPTURE_TASK_NAME, DAILY_CHECKIN_TASK_NAME, REVIEW_ACTION_TASK_NAME, runBackgroundCapture, runDailyCheckInTask, runReviewActionDrain } from './src/services/backgroundCapture';

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);

// Investment reminders: plan, balance and account changes (here or in a background task, e.g. a balance from an SMS)
// refresh the native reminder copy. The app also hands it over at every start (App.tsx).
installInvestmentAlarmSync({ port: getNativeInvestAlarms(), getDb: getServiceDb, currencyCode: () => AsyncStorage.getItem(currencyStorageKey) });

// Payments that arrive while Velnora is closed are processed here, with no UI.
AppRegistry.registerHeadlessTask(CAPTURE_TASK_NAME, () => runBackgroundCapture);
// A category button tapped on a review notification while Velnora is closed.
AppRegistry.registerHeadlessTask(REVIEW_ACTION_TASK_NAME, () => runReviewActionDrain);
// The end-of-day check-in alarm fired while Velnora is closed.
AppRegistry.registerHeadlessTask(DAILY_CHECKIN_TASK_NAME, () => runDailyCheckInTask);
