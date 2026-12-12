FROM denoland/deno:2.9.9

RUN apt-get update && apt-get install -y --no-install-recommends pandoc \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY deno.json deno.lock ./
COPY src ./src

CMD ["deno", "task", "start"]
