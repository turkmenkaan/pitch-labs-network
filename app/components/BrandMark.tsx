// The Pitch Labs microphone badge, shown beside the wordmark in every header.
export default function BrandMark({ size = 30 }: { size?: number }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/brand/pitch-labs-mark.png"
      alt="Pitch Labs"
      width={size}
      height={size}
      className="brand-mark"
      data-testid="brand-mark"
    />
  );
}
