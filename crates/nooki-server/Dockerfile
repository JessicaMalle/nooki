FROM rust:1-bookworm AS build
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
COPY src-tauri/Cargo.toml ./src-tauri/
COPY src-tauri/src ./src-tauri/src
RUN cargo build --locked --release -p nooki-server

FROM debian:bookworm-slim
LABEL org.opencontainers.image.source="https://github.com/JessicaMalle/nooki"
LABEL org.opencontainers.image.description="Nooki Collaboration self-hosted server"
LABEL org.opencontainers.image.licenses="MIT"
RUN mkdir /data && chown 10001:10001 /data
COPY --from=build /app/target/release/nooki-server /usr/local/bin/
USER 10001:10001
ENV NOOKI_DATA=/data NOOKI_BIND=0.0.0.0:7490
EXPOSE 7490
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["/usr/local/bin/nooki-server", "healthcheck"]
ENTRYPOINT ["/usr/local/bin/nooki-server"]
