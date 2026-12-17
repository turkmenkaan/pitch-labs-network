// The Pitch Labs microphone beside the wordmark in every header. Transparent
// artwork in two tints: `onDark` for the purple landing page, the default for
// the cream app headers.
export default function BrandMark({
  size = 34,
  onDark = false,
}: {
  size?: number;
  onDark?: boolean;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={onDark ? "/brand/mark-for-dark-bg.png" : "/brand/mark-for-light-bg.png"}
      alt="Pitch Labs"
      width={size}
      height={size}
      className="brand-mark"
      data-testid="brand-mark"
    />
  );
}
