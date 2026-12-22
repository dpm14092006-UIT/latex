FROM node:24-alpine
WORKDIR /app
COPY electron/sync/lan-sync-transport.cjs electron/sync/sync-relay-server.cjs ./electron/sync/
USER node
EXPOSE 8787
ENV RELAY_BIND=0.0.0.0 PORT=8787
CMD ["node", "electron/sync/sync-relay-server.cjs"]
