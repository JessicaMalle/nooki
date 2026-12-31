FROM rust:1-bookworm AS build
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
COPY src-tauri/Cargo.toml ./src-tauri/
COPY src-tauri/src ./src-tauri/src
RUN cargo build --locked --release -p nooki-server

FROM debian:bookworm-slim
RUN mkdir /data && chown 10001:10001 /data
COPY --from=build /app/target/release/nooki-server /usr/local/bin/
USER 10001:10001
ENV NOOKI_DATA=/data NOOKI_BIND=0.0.0.0:7490
ENTRYPOINT ["/usr/local/bin/nooki-server"]
