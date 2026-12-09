export default function Home() {
  return (
    <main
      style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        padding: "24px",
        background: "#07110d",
        color: "#f4fff8",
        fontFamily: "Arial, sans-serif",
      }}
    >
      <section style={{ width: "100%", maxWidth: "560px", textAlign: "center" }}>
        <p
          style={{
            color: "#68dba4",
            fontSize: "12px",
            letterSpacing: "0.24em",
            textTransform: "uppercase",
          }}
        >
          Intelligence platform
        </p>
        <h1 style={{ margin: "18px 0", fontSize: "clamp(48px, 12vw, 88px)" }}>
          KAEL
        </h1>
        <p style={{ color: "#c1d4ca", lineHeight: 1.7 }}>
          A nova experiência está sendo preparada.
        </p>
        <p style={{ color: "#8ca397", fontSize: "14px", lineHeight: 1.7 }}>
          A página inicial será reconstruída a partir do seu projeto no Figma.
        </p>
      </section>
    </main>
  );
}
