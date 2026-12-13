import React from "react";
import { Document, Page, View, Text, Image, StyleSheet } from "@react-pdf/renderer";
import type { InvoiceDto, InvoiceItemDto } from "@/application/dto";
import type { CompanyRecord } from "@/application/ports/company-repository";
import type { CustomerRecord } from "@/application/ports/customer-repository";
import type { CompanySettingsRecord } from "@/application/ports/company-settings-repository";
import type { TemplateDefinition } from "./registry";

export interface RahaTextilesTemplateProps {
  invoice: InvoiceDto;
  company: CompanyRecord;
  customer: CustomerRecord;
  template?: TemplateDefinition;
  settings?: CompanySettingsRecord | null;
  qrDataUrl: string | null;
  logoDataUrl?: string | null;
  backgroundDataUrl?: string | null;
  signatureDataUrl?: string | null;
}

// ─── Number & Date Formatting Helpers ──────────────────────────────────────────

function toNumber(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0;
  const n = typeof value === "number" ? value : parseFloat(String(value));
  return Number.isFinite(n) ? n : 0;
}

// Exact representation: never pad, round or truncate (e.g. 23.4646916641601264
// must print with its full tail). Only the integer part gets thousands commas.
function formatExactAmount(val: string | number | null | undefined): string {
  if (val === null || val === undefined || val === "") return "0.00";
  const str = String(val).trim();
  if (isNaN(Number(str))) return str;
  const isNegative = str.startsWith("-");
  const cleanStr = isNegative ? str.slice(1) : str;
  const parts = cleanStr.split(".");
  const intPart = parts[0] || "0";
  const decPart = parts[1];
  const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const result = decPart !== undefined ? `${formattedInt}.${decPart}` : formattedInt;
  return isNegative ? `-${result}` : result;
}

// Issue date only, DD/MM/YYYY — no time component (guideline).
function formatDate(iso?: string | null): string {
  if (!iso) return "";
  const clean = iso.slice(0, 10);
  const parts = clean.split("-");
  if (parts.length === 3) {
    const [y, m, d] = parts;
    return `${d}/${m}/${y}`;
  }
  return clean;
}

function normalizeVatRatePercent(rawVat: number): number {
  if (!Number.isFinite(rawVat) || rawVat < 0) return 15;
  return rawVat <= 1 && rawVat > 0 ? Math.round(rawVat * 10000) / 100 : rawVat;
}

// ─── Arabic Tafqeet: spell out the final total due (guideline) ────────────────
const ONES = ["", "واحد", "اثنان", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمانية", "تسعة"];
const TEENS = [
  "عشرة", "أحد عشر", "اثنا عشر", "ثلاثة عشر", "أربعة عشر", "خمسة عشر",
  "ستة عشر", "سبعة عشر", "ثمانية عشر", "تسعة عشر",
];
const TENS = ["", "عشرة", "عشرون", "ثلاثون", "أربعون", "خمسون", "ستون", "سبعون", "ثمانون", "تسعون"];
const HUNDREDS = [
  "", "مائة", "مائتان", "ثلاثمائة", "أربعمائة", "خمسمائة", "ستمائة", "سبعمائة", "ثمانمائة", "تسعمائة",
];

function convertGroup(n: number): string {
  let res = "";
  const h = Math.floor(n / 100);
  const rem = n % 100;
  if (h > 0) res += HUNDREDS[h];
  if (rem > 0) {
    if (res) res += " و ";
    if (rem < 10) res += ONES[rem];
    else if (rem < 20) res += TEENS[rem - 10];
    else {
      const u = rem % 10;
      const t = Math.floor(rem / 10);
      if (u > 0) res += ONES[u] + " و " + TENS[t];
      else res += TENS[t];
    }
  }
  return res;
}

function numberToArabicWords(num: number): string {
  if (num === 0) return "صفر";
  const millions = Math.floor(num / 1000000);
  const thousands = Math.floor((num % 1000000) / 1000);
  const remainder = Math.floor(num % 1000);
  let out = "";
  if (millions > 0) {
    if (millions === 1) out += "مليون";
    else if (millions === 2) out += "مليونان";
    else if (millions <= 10) out += convertGroup(millions) + " ملايين";
    else out += convertGroup(millions) + " مليون";
  }
  if (thousands > 0) {
    if (out) out += " و ";
    if (thousands === 1) out += "ألف";
    else if (thousands === 2) out += "ألفان";
    else if (thousands <= 10) out += convertGroup(thousands) + " آلاف";
    else out += convertGroup(thousands) + " ألف";
  }
  if (remainder > 0) {
    if (out) out += " و ";
    out += convertGroup(remainder);
  }
  return out;
}

function tafqeet(val: string | number): string {
  const num = typeof val === "number" ? val : parseFloat(String(val)) || 0;
  if (num <= 0) return "صفر ريال سعودي لا غير";
  const riyals = Math.floor(num);
  const halalas = Math.round((num - riyals) * 100);
  let text = "فقط " + numberToArabicWords(riyals) + " ريال سعودي";
  if (halalas > 0) text += " و " + numberToArabicWords(halalas) + " هللة";
  return text + " لا غير";
}

// ─── Component ───────────────────────────────────────────────────────────────

const has = (v: unknown): boolean => v !== null && v !== undefined && v !== "";

// ─── BiDi-safe pieces ─────────────────────────────────────────────────────────
// React-PDF flips a colon that shares a <Text> with Arabic, so Arabic label,
// colon and value are always three sibling <Text>s in a row-reverse container
// (label renders on the right, value on the left).
function ArPair({ label, value, size = 9 }: { label: string; value: string; size?: number }) {
  return (
    <View style={styles.arPair}>
      <Text style={[styles.bold, { fontSize: size }]}>{label}</Text>
      <Text style={[styles.bold, { fontSize: size, marginHorizontal: 2 }]}>:</Text>
      <Text style={[styles.bold, { fontSize: size }]}>{value}</Text>
    </View>
  );
}

// ─── Component ───────────────────────────────────────────────────────────────

export function RahaTextilesTemplate({
  invoice,
  company,
  customer,
  settings,
  qrDataUrl,
  logoDataUrl,
  backgroundDataUrl,
}: RahaTextilesTemplateProps) {
  const isLetter = settings?.paperSize === "Letter";
  const basePageWidth = isLetter ? 612 : 595.28;
  const basePageHeight = isLetter ? 792 : 841.89;
  const logoSource = logoDataUrl || company.logoUrl;

  // ── Company ──
  const cAr = company.nameAr || "";
  const cEn = company.nameEn || "";
  const cityLine = [company.addressCity, company.addressDistrict, company.addressStreet]
    .filter(has)
    .join(" - ");
  const arAddrNums: { label: string; value: string }[] = [
    { label: "رقم المبنى", value: company.addressBuildingNumber || "" },
    { label: "الرقم الفرعي", value: company.addressAdditionalNumber || "" },
    { label: "الرمز البريدي", value: company.addressPostalCode || "" },
  ].filter((p) => has(p.value));
  const enAddrNums = [
    has(company.addressBuildingNumber) ? `Building No. ${company.addressBuildingNumber}` : "",
    has(company.addressAdditionalNumber) ? `Secondary No. ${company.addressAdditionalNumber}` : "",
    has(company.addressPostalCode) ? `Postal Code. ${company.addressPostalCode}` : "",
  ].filter(has).join(" - ");

  // ── Customer ──
  const custName = customer.nameAr || customer.nameEn || "";
  const custUnified = customer.unifiedNumber || "";
  const custAddrText = [
    customer.addressCity,
    customer.addressDistrict,
    customer.addressStreet,
    customer.addressBuildingNumber,
    customer.addressAdditionalNumber,
  ].filter(has).join(" ");
  const custPostal = customer.addressPostalCode || "";

  // ── Invoice meta ──
  const invoiceNumber = invoice.invoiceNumber ?? "";
  const issueDate = formatDate(invoice.issueDate);
  const footerText = company.footerText || "";

  // ── Items & totals ──
  const items: InvoiceItemDto[] = invoice.items || [];
  let computedGross = 0;
  let lineDiscounts = 0;
  let computedVat = 0;
  let computedTaxable = 0;
  const rows = items.map((item, idx) => {
    const qty = toNumber(item.quantity);
    const price = toNumber(item.unitPrice);
    const gross = qty * price;
    const disc = toNumber(item.discountAmount);
    // Discount is subtracted from qty*price before VAT; clamp so a discount can
    // never produce a negative taxable amount.
    const taxable = has(item.lineSubtotal) ? toNumber(item.lineSubtotal) : Math.max(0, gross - disc);
    const vatPct = has(item.vatRate) ? normalizeVatRatePercent(toNumber(item.vatRate)) : 15;
    const vat = has(item.lineVat) ? toNumber(item.lineVat) : taxable * (vatPct / 100);
    computedGross += gross;
    lineDiscounts += disc;
    computedVat += vat;
    computedTaxable += taxable;
    return {
      key: item.position ?? idx,
      desc: item.description || "",
      qty: item.quantity,
      price: item.unitPrice,
      vatPct,
      disc,
      gross,
      vatDisplay: has(item.lineVat) ? item.lineVat : vat,
      totalDisplay: has(item.lineTotal) ? item.lineTotal : taxable + vat,
    };
  });

  const invoiceDiscount = toNumber(invoice.discountAmount);
  const totalDiscount = lineDiscounts + invoiceDiscount;
  const subtotalNum = has(invoice.subtotal) ? toNumber(invoice.subtotal) : computedTaxable;
  const netExclVat = Math.max(0, subtotalNum - invoiceDiscount);
  const totalVatNum = has(invoice.vatAmount) ? toNumber(invoice.vatAmount) : computedVat;
  const grandNum = has(invoice.total) ? toNumber(invoice.total) : netExclVat + totalVatNum;

  // Prefer raw strings so long decimal tails are printed untouched.
  const grossDisplay = totalDiscount > 0 ? computedGross : (has(invoice.subtotal) ? invoice.subtotal : computedTaxable);
  const netDisplay = invoiceDiscount === 0 && has(invoice.subtotal) ? invoice.subtotal : netExclVat;
  const vatDisplay = has(invoice.vatAmount) ? invoice.vatAmount : totalVatNum;
  const grandDisplay = has(invoice.total) ? invoice.total : grandNum;
  const tafqeetText = grandNum > 0 ? tafqeet(invoice.total ?? grandNum) : "";

  const totalsRows: { en: string; ar: string; value: string | number; tafqeet?: boolean }[] = [
    { en: "Total", ar: "المجموع", value: grossDisplay },
    { en: "Discount", ar: "الخصم", value: totalDiscount },
    { en: "Total Before Tax", ar: "الاجمالي قبل الضريبة", value: netDisplay },
    { en: "Total Vat", ar: "مجموع ضريبة القيمة المضافة", value: vatDisplay },
    { en: "Total With Tax", ar: "إجمالي شامل الضريبة", value: grandDisplay, tafqeet: true },
    { en: "Paid", ar: "المبلغ المدفوع", value: grandDisplay },
    { en: "Balance Due", ar: "المتبقي", value: 0 },
  ];

  // One page always: grow the page height instead of breaking onto page 2.
  let extra = Math.max(0, rows.length - 8) * 26;
  if (invoice.notes) extra += 40;
  if (invoice.terms) extra += 40;
  if (footerText) extra += 20;
  if (customer.phone) extra += 16;
  if (customer.email) extra += 16;
  const pageSize = [basePageWidth, basePageHeight + extra] as [number, number];

  return (
    <Document title={`فاتورة ضريبية ${invoiceNumber}`} author={cAr || cEn} subject="Tax Invoice">
      <Page size={pageSize} style={styles.page} wrap={false}>
        {backgroundDataUrl ? <Image src={backgroundDataUrl} style={styles.bg} fixed /> : null}

        {/* ─── Header: English (left) · logo (center) · Arabic (right) ─── */}
        <View style={styles.header}>
          <View style={styles.headerEn}>
            {cEn ? <Text style={styles.nameEn}>{cEn}</Text> : null}
            {company.crNumber ? <Text style={styles.enLine}>C.R. {company.crNumber}</Text> : null}
            <Text style={styles.enLine}>VAT No. : {company.vatNumber}</Text>
            {cityLine ? <Text style={styles.enSmall}>{cityLine}</Text> : null}
            {enAddrNums ? <Text style={styles.enSmall}>{enAddrNums}</Text> : null}
            {company.phone ? <Text style={styles.enSmall}>Phone: {company.phone}</Text> : null}
            {company.email ? <Text style={styles.enSmall}>Email: {company.email}</Text> : null}
            {company.website ? <Text style={styles.enSmall}>{company.website}</Text> : null}
          </View>

          <View style={styles.headerLogo}>
            {/* No placeholder when the company has no logo. */}
            {logoSource ? <Image src={logoSource} style={styles.logo} /> : null}
          </View>

          <View style={styles.headerAr}>
            <Text style={styles.nameAr}>{cAr}</Text>
            {company.crNumber ? <ArPair label="السجل التجاري" value={company.crNumber} size={10} /> : null}
            <ArPair label="الرقم الضريبي" value={company.vatNumber} size={10} />
            {cityLine ? <Text style={styles.arSmall}>{cityLine}</Text> : null}
            {arAddrNums.length > 0 ? (
              <View style={styles.arWrap}>
                {arAddrNums.map((p, i) => (
                  <View key={p.label} style={styles.arPair}>
                    <Text style={styles.arSmall}>{p.label}</Text>
                    <Text style={[styles.arSmall, { marginHorizontal: 2 }]}>:</Text>
                    <Text style={styles.arSmallBold}>{p.value}</Text>
                    {i < arAddrNums.length - 1 ? <Text style={[styles.arSmall, { marginHorizontal: 3 }]}>-</Text> : null}
                  </View>
                ))}
              </View>
            ) : null}
            {company.phone ? <ArPair label="الهاتف" value={company.phone} size={8} /> : null}
            {company.email ? <ArPair label="البريد الإلكتروني" value={company.email} size={8} /> : null}
          </View>
        </View>

        <View style={styles.titleRow}>
          <Text style={styles.titleEn}>Tax Invoice</Text>
          <Text style={styles.titleSep}>-</Text>
          <Text style={styles.titleAr}>فاتورة ضريبية</Text>
        </View>

        {/* ─── Invoice info grid + QR ─── */}
        <View style={styles.infoBox}>
          <View style={styles.infoTable}>
            {[
              { en: "Invoice Number", v: invoiceNumber, ar: "رقم الفاتورة" },
              { en: "Invoice Date", v: issueDate, ar: "تاريخ الفاتورة" },
              { en: "Invoice Issue Date", v: issueDate, ar: "تاريخ اصدار الفاتورة" },
            ].map((r) => (
              <View key={r.en} style={styles.infoRow}>
                <View style={[styles.infoCell, styles.infoEn]}><Text style={styles.infoEnText}>{r.en}</Text></View>
                <View style={[styles.infoCell, styles.infoVal]}><Text style={styles.infoValText}>{r.v}</Text></View>
                <View style={[styles.infoCell, styles.infoAr]}><Text style={styles.infoArText}>{r.ar}</Text></View>
              </View>
            ))}
            <View style={[styles.infoRow, styles.infoRowLast]}>
              <View style={[styles.infoCell, styles.infoEn, styles.infoTall]}><Text style={styles.infoEnText}>Payment</Text></View>
              <View style={[styles.infoCell, styles.infoVal, styles.infoTall]}><Text style={styles.infoArText}>نقدي</Text></View>
              <View style={[styles.infoCell, styles.infoAr, styles.infoTall]}><Text style={styles.infoArText}>طريقة الدفع</Text></View>
            </View>
          </View>
          <View style={styles.qrCell}>
            {qrDataUrl ? <Image src={qrDataUrl} style={styles.qr} /> : null}
          </View>
        </View>

        {/* ─── Customer ─── */}
        <View style={styles.custBlock}>
          <View style={styles.custRow}>
            <Text style={styles.custEn}>Customer Name :</Text>
            <Text style={styles.custVal}>{custName}</Text>
            <Text style={styles.custAr}>اسم العميل</Text>
          </View>
          <View style={styles.custRow}>
            <Text style={styles.custEn}>Customer  Address :</Text>
            <View style={styles.custValWrap}>
              {custPostal ? (
                <>
                  <Text style={styles.custValInline}>{custPostal}</Text>
                  <Text style={[styles.custValInline, { marginHorizontal: 2 }]}>:</Text>
                  <Text style={styles.custValInline}>الرمز البريدي</Text>
                </>
              ) : null}
              <Text style={[styles.custValInline, { marginLeft: 4 }]}>{custAddrText}</Text>
            </View>
            <Text style={styles.custAr}>عنوان العميل</Text>
          </View>
          <View style={styles.custRow}>
            {/* "Purchase Order" slot repurposed for the customer's Unified / CR number. */}
            <Text style={styles.custEn}>C.R. / Unified No :</Text>
            <Text style={styles.custMidVal}>{custUnified}</Text>
            <Text style={styles.custMidAr}>الرقم الموحد</Text>
            <Text style={styles.custVatEn}>Vat No :</Text>
            <Text style={styles.custVatVal}>{customer.vatNumber || ""}</Text>
            <Text style={styles.custAr}>الرقم الضريبي للعميل</Text>
          </View>
          {customer.phone ? (
            <View style={styles.custRow}>
              <Text style={styles.custEn}>Phone :</Text>
              <Text style={styles.custVal}>{customer.phone}</Text>
              <Text style={styles.custAr}>جوال العميل</Text>
            </View>
          ) : null}
          {customer.email ? (
            <View style={styles.custRow}>
              <Text style={styles.custEn}>Email :</Text>
              <Text style={styles.custVal}>{customer.email}</Text>
              <Text style={styles.custAr}>البريد الإلكتروني</Text>
            </View>
          ) : null}
        </View>
        <View style={styles.orangeRule} />

        {/* ─── Items table ─── */}
        <View style={styles.table}>
          <View style={[styles.tr, styles.thRow]}>
            {COLS.map((c, i) => (
              <View key={c.en} style={[styles.td, { width: c.w }, i === COLS.length - 1 ? styles.tdLast : {}]}>
                <Text style={styles.thAr}>{c.ar}</Text>
                <Text style={styles.thEn}>{c.en}</Text>
              </View>
            ))}
          </View>
          {rows.map((r) => (
            <View key={r.key} style={[styles.tr, styles.itemRow]}>
              {/* Code & Unit columns intentionally empty: no source data. */}
              <View style={[styles.td, { width: COLS[0].w }]}><Text> </Text></View>
              <View style={[styles.td, { width: COLS[1].w, alignItems: "flex-end" }]}>
                <Text style={styles.descText}>{r.desc}</Text>
              </View>
              <View style={[styles.td, { width: COLS[2].w }]}><Text> </Text></View>
              <View style={[styles.td, { width: COLS[3].w, alignItems: "flex-end" }]}>
                <Text style={styles.numText}>{formatExactAmount(r.qty)}</Text>
              </View>
              <View style={[styles.td, { width: COLS[4].w, alignItems: "flex-end" }]}>
                <Text style={styles.numText}>{formatExactAmount(r.price)}</Text>
              </View>
              <View style={[styles.td, { width: COLS[5].w }]}>
                <Text style={styles.numText}>{`${r.vatPct} %`}</Text>
              </View>
              <View style={[styles.td, { width: COLS[6].w, alignItems: "flex-end" }]}>
                <Text style={styles.numText}>{formatExactAmount(r.vatDisplay)}</Text>
              </View>
              <View style={[styles.td, styles.tdLast, { width: COLS[7].w, alignItems: "flex-end" }]}>
                {r.disc > 0 ? (
                  <Text style={styles.discText}>{`${formatExactAmount(r.gross)} - ${formatExactAmount(r.disc)}`}</Text>
                ) : null}
                <Text style={styles.numText}>{formatExactAmount(r.totalDisplay)}</Text>
              </View>
            </View>
          ))}

          {/* ─── Totals: blank left block, label spans Unit→Tax Amt, value under Total ─── */}
          {totalsRows.map((t, i) => {
            const leftTop = i === 0 || t.tafqeet || totalsRows[i - 1]?.tafqeet;
            return (
              <View key={t.en} style={styles.totRow}>
                <View style={[styles.totLeft, leftTop ? styles.topBorder : {}]}>
                  {t.tafqeet && tafqeetText ? <Text style={styles.tafqeet}>{tafqeetText}</Text> : null}
                </View>
                <View style={[styles.totLabel, styles.topBorder]}>
                  <Text style={styles.totEn}>{t.en}</Text>
                  <Text style={styles.totAr}>{t.ar}</Text>
                </View>
                <View style={[styles.totVal, styles.topBorder]}>
                  <Text style={styles.numText}>{formatExactAmount(t.value)}</Text>
                </View>
              </View>
            );
          })}
        </View>

        {/* ─── Signatures ─── */}
        <View style={styles.signRow}>
          <View style={styles.signSide}>
            <Text style={styles.signEn}>Sales</Text>
            <Text style={styles.dots}>........................................</Text>
            <Text style={styles.signAr}>البائع</Text>
          </View>
          <View style={styles.signSide}>
            <Text style={styles.signEn}>Receiver</Text>
            <Text style={styles.dots}>........................................</Text>
            <Text style={styles.signAr}>المستلم</Text>
          </View>
        </View>

        {invoice.notes ? (
          <View style={styles.noteBox}>
            <Text style={styles.noteTitle}>ملاحظات</Text>
            <Text style={styles.noteText}>{invoice.notes}</Text>
          </View>
        ) : null}
        {invoice.terms ? (
          <View style={styles.noteBox}>
            <Text style={styles.noteTitle}>الشروط والأحكام</Text>
            <Text style={styles.noteText}>{invoice.terms}</Text>
          </View>
        ) : null}

        {/* ─── Footer pinned to page bottom ─── */}
        <View style={styles.footer}>
          {footerText ? <Text style={styles.footerText}>{footerText}</Text> : null}
          <View style={styles.footerRule} />
          <Text style={styles.pageNo}>الصفحة 1 من 1</Text>
        </View>
      </Page>
    </Document>
  );
}

// Left→right column order exactly as the reference: Code … Total.
const COLS = [
  { en: "Code", ar: "الرمز", w: "8%" },
  { en: "Description", ar: "البيان", w: "36%" },
  { en: "Unit", ar: "الوحدة", w: "7%" },
  { en: "Qty", ar: "الكمية", w: "9%" },
  { en: "Price", ar: "السعر", w: "9%" },
  { en: "Tax%", ar: "الضريبة", w: "7%" },
  { en: "Tax Amt", ar: "مبلغ الضريبة", w: "11%" },
  { en: "Total", ar: "المجموع", w: "13%" },
] as const;

const BORDER = "#000000";
const PEACH = "#F8CBAD";
const ORANGE = "#F4B183";

const styles = StyleSheet.create({
  page: {
    fontFamily: "Tajawal",
    fontSize: 9,
    color: "#000000",
    backgroundColor: "#FFFFFF",
    paddingTop: 34,
    paddingBottom: 60,
    paddingHorizontal: 34,
  },
  bg: { position: "absolute", top: "30%", left: "25%", width: "50%", opacity: 0.06 },
  bold: { fontWeight: "bold" },

  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  headerEn: { width: "40%", alignItems: "flex-start" },
  headerLogo: { width: "20%", alignItems: "center", paddingTop: 6 },
  headerAr: { width: "40%", alignItems: "flex-end" },
  logo: { width: 86, height: 86, objectFit: "contain" },
  nameEn: { fontSize: 10.5, fontWeight: "bold", marginBottom: 6 },
  nameAr: { fontSize: 11, fontWeight: "bold", marginBottom: 6, textAlign: "right" },
  enLine: { fontSize: 10, fontWeight: "bold", marginBottom: 6 },
  enSmall: { fontSize: 8, fontWeight: "bold", marginBottom: 5 },
  arSmall: { fontSize: 7.5, textAlign: "right" },
  arSmallBold: { fontSize: 8, fontWeight: "bold" },
  arPair: { flexDirection: "row-reverse", alignItems: "center", marginBottom: 5 },
  arWrap: { flexDirection: "row-reverse", flexWrap: "wrap", marginBottom: 1 },

  titleRow: { flexDirection: "row", justifyContent: "center", alignItems: "center", marginTop: 2, marginBottom: 10 },
  titleEn: { fontSize: 9, fontWeight: "bold" },
  titleSep: { fontSize: 9, fontWeight: "bold", marginHorizontal: 4 },
  titleAr: { fontSize: 9, fontWeight: "bold" },

  infoBox: { flexDirection: "row", borderWidth: 1, borderColor: BORDER, height: 158 },
  infoTable: { width: "68%", borderRightWidth: 1, borderColor: BORDER },
  infoRow: { flexDirection: "row", borderBottomWidth: 1, borderColor: BORDER, height: 16 },
  infoRowLast: { flexGrow: 1, borderBottomWidth: 0 },
  infoTall: { justifyContent: "flex-start", paddingTop: 2 },
  infoCell: { justifyContent: "center", alignItems: "center", borderRightWidth: 1, borderColor: BORDER },
  infoEn: { width: "27%" },
  infoVal: { width: "37%" },
  infoAr: { width: "36%", borderRightWidth: 0 },
  infoEnText: { fontSize: 9, fontWeight: "bold" },
  infoValText: { fontSize: 9.5, fontWeight: "bold" },
  infoArText: { fontSize: 8, fontWeight: "bold" },
  qrCell: { width: "32%", alignItems: "center", justifyContent: "center" },
  qr: { width: 128, height: 128 },

  custBlock: { marginTop: 22, paddingHorizontal: 4 },
  custRow: { flexDirection: "row", alignItems: "center", marginBottom: 6 },
  custEn: { width: "22%", fontSize: 9, fontWeight: "bold" },
  custVal: { flexGrow: 1, flexBasis: 0, fontSize: 8.5, fontWeight: "bold", textAlign: "right" },
  custValWrap: { flexGrow: 1, flexBasis: 0, flexDirection: "row", justifyContent: "flex-end", alignItems: "center" },
  custValInline: { fontSize: 8.5, fontWeight: "bold" },
  custAr: { width: "18%", fontSize: 8.5, fontWeight: "bold", textAlign: "right", paddingLeft: 10 },
  custMidVal: { width: "14%", fontSize: 8.5, fontWeight: "bold", textAlign: "right" },
  custMidAr: { width: "10%", fontSize: 8, fontWeight: "bold", textAlign: "right", paddingRight: 4 },
  custVatEn: { width: "10%", fontSize: 9, fontWeight: "bold", paddingLeft: 6 },
  custVatVal: { flexGrow: 1, flexBasis: 0, fontSize: 9, fontWeight: "bold", textAlign: "right" },
  orangeRule: { height: 1, backgroundColor: ORANGE, marginHorizontal: "12%", marginTop: 6, marginBottom: 24 },

  table: { borderLeftWidth: 1, borderBottomWidth: 1, borderColor: BORDER },
  tr: { flexDirection: "row" },
  thRow: { backgroundColor: PEACH, borderTopWidth: 1, borderColor: BORDER },
  itemRow: { borderTopWidth: 1, borderColor: BORDER, minHeight: 24 },
  td: { borderRightWidth: 1, borderColor: BORDER, paddingHorizontal: 3, paddingVertical: 2, alignItems: "center", justifyContent: "center" },
  tdLast: {},
  thAr: { fontSize: 7, fontWeight: "bold" },
  thEn: { fontSize: 8.5, fontWeight: "bold" },
  descText: { fontSize: 9, textAlign: "right" },
  numText: { fontSize: 9 },
  discText: { fontSize: 6.5, color: "#555555" },

  totRow: { flexDirection: "row", minHeight: 16 },
  totLeft: { width: "44%", borderRightWidth: 1, borderColor: BORDER, justifyContent: "center", alignItems: "flex-end", paddingHorizontal: 6 },
  totLabel: { width: "43%", flexDirection: "row", justifyContent: "center", alignItems: "center", borderRightWidth: 1, borderColor: BORDER },
  totVal: { width: "13%", alignItems: "flex-end", justifyContent: "center", borderRightWidth: 1, borderColor: BORDER, paddingHorizontal: 3 },
  topBorder: { borderTopWidth: 1, borderColor: BORDER },
  totEn: { fontSize: 9, fontWeight: "bold", marginRight: 3 },
  totAr: { fontSize: 7.5, fontWeight: "bold" },
  tafqeet: { fontSize: 8.5, textAlign: "right" },

  signRow: { flexDirection: "row", justifyContent: "space-between", marginTop: 34, paddingHorizontal: 30 },
  signSide: { flexDirection: "row", alignItems: "flex-end" },
  signEn: { fontSize: 10, fontWeight: "bold", marginRight: 4 },
  dots: { fontSize: 8, color: "#444444" },
  signAr: { fontSize: 10, fontWeight: "bold", marginLeft: 4 },

  noteBox: { marginTop: 14, alignItems: "flex-end" },
  noteTitle: { fontSize: 9, fontWeight: "bold", marginBottom: 2 },
  noteText: { fontSize: 8.5, textAlign: "right" },

  footer: { position: "absolute", bottom: 24, left: 34, right: 34, alignItems: "center" },
  footerText: { fontSize: 8, textAlign: "center", marginBottom: 4 },
  footerRule: { height: 1, width: "85%", backgroundColor: ORANGE, marginBottom: 6 },
  pageNo: { fontSize: 8 },
});
