import { Owl } from "./Common";

// The project mark sits in front of thin topographic contours. The landscape
// is decorative and never represents measurements of the selected binary.
export function OwlScene() {
  return (
    <div aria-hidden="true" className="owl-scene">
      <div className="red-horizon" />
      <svg className="contour" viewBox="0 0 400 200" preserveAspectRatio="none">
        <g stroke="currentColor" fill="none">
          {Array.from({ length: 22 }, (_, i) => (
            <path
              key={i}
              opacity={0.62 - i * 0.022}
              d={`M-3 ${83 + i * 6} C70 ${119 + i * 5},96 ${26 + i * 7},188 ${103 + i * 4} S305 ${101 + i * 6},404 ${56 + i * 7}`}
            />
          ))}
        </g>
      </svg>
      <Owl size={145} />
    </div>
  );
}
