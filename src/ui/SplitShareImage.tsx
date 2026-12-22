import Svg, { Rect, Text as SvgText } from 'react-native-svg';
import { Fragment } from 'react';
import { View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';

export interface SplitImageData {
  title: string; total: string; date: string; category: string; group?: string;
  planned: boolean; payer: string; rows: { name: string; amount: string }[];
}

/** Rendered outside the visible sheet so SVG can export a crisp PNG of the share summary. */
export function SplitShareImage({ data, register }: { data: SplitImageData; register: (node: Svg | null) => void }) {
  const height = 540 + data.rows.length * 62 + (data.group ? 30 : 0);
  return <View pointerEvents="none" style={{ position: 'absolute', left: -10000, top: 0 }}>
    <Svg ref={register} width={900} height={height} viewBox={`0 0 900 ${height}`}>
      <Rect x="0" y="0" width="900" height={height} fill="#F8F7FC" />
      <Rect x="40" y="40" width="820" height={height - 80} rx="36" fill="#FFFFFF" stroke="#E8E6EF" strokeWidth="2" />
      <SvgText x="80" y="100" fontSize="26" fontWeight="600" fill="#5543B7">VELNORA  ·  {data.planned ? 'PLANNED PAYMENT' : 'SHARED EXPENSE'}</SvgText>
      <SvgText x="80" y="166" fontSize="47" fontWeight="700" fill="#181825">{data.title}</SvgText>
      <SvgText x="80" y="242" fontSize="66" fontWeight="700" fill="#181825">{data.total}</SvgText>
      <SvgText x="80" y="291" fontSize="25" fill="#6C6A7A">{data.planned ? 'Planned for' : 'Paid on'} {data.date}  ·  {data.category}</SvgText>
      {data.group ? <SvgText x="80" y="327" fontSize="25" fill="#6C6A7A">Group: {data.group}</SvgText> : null}
      <Rect x="80" y={data.group ? 358 : 328} width="740" height="2" fill="#E8E6EF" />
      <SvgText x="80" y={data.group ? 402 : 372} fontSize="26" fontWeight="600" fill="#181825">Who owes what</SvgText>
      {data.rows.map((row, i) => {
        const y = (data.group ? 455 : 425) + i * 62;
        return <Fragment key={`${row.name}-${i}`}>
          <SvgText x="80" y={y} fontSize="27" fill="#181825">{row.name}</SvgText>
          <SvgText x="820" y={y} textAnchor="end" fontSize="27" fontWeight="700" fill="#181825">{row.amount}</SvgText>
        </Fragment>;
      })}
      <SvgText x="80" y={height - 87} fontSize="23" fill="#6C6A7A">{data.planned ? 'Will be paid by' : 'Paid by'} {data.payer}</SvgText>
      {data.planned ? <SvgText x="80" y={height - 52} fontSize="19" fill="#6C6A7A">Balances update after the payment is marked paid.</SvgText> : null}
    </Svg>
  </View>;
}

export async function shareSplitImage(svg: Svg | null): Promise<void> {
  if (!svg) throw new Error('The share image is still loading.');
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is unavailable on this device.');
  // Android's SVG module requires BOTH width and height when options are supplied. Use the
  // SVG's rendered dimensions instead; passing only width crashes on the native UI thread.
  const base64 = await new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Share image was not rendered.')), 5000);
    svg.toDataURL((value) => { clearTimeout(timeout); resolve(value); });
  });
  const uri = `${FileSystem.cacheDirectory}velnora-split-${Date.now()}.png`;
  await FileSystem.writeAsStringAsync(uri, base64, { encoding: FileSystem.EncodingType.Base64 });
  try { await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Share split' }); }
  finally { await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined); }
}
