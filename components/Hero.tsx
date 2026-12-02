import { formatInteger } from "@/lib/format";

type Props = {
  companyCount: number;
  venueCount: number;
  minHistoryYears: number;
};

export default function Hero({ companyCount, venueCount, minHistoryYears }: Props) {
  return (
    <div>
      <h1>Die {formatInteger(companyCount)} Schwergewichte der Weltbörsen</h1>
      <p className="lede">
        Jeden Handelstag liest der Screener {venueCount} Börsen aus und behält alle
        Unternehmen ab 50 Mrd. USD Marktkapitalisierung. Jedes Unternehmen wird einmal
        geführt — an seiner primären Börse, nur mit Stammaktien; Hinterlegungsscheine,
        Zweitnotierungen, Anleihen, Fonds und Zertifikate fallen weg. Voraussetzung sind
        mindestens {minHistoryYears} Jahre Kursgeschichte.
      </p>
    </div>
  );
}
