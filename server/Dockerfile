FROM node:24-bookworm-slim
ENV NODE_ENV=production DATABASE_PATH=/var/data/store.sqlite
WORKDIR /app
RUN install -d -m 0700 -o node -g node /var/data
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit
COPY *.js products.json ./
COPY routes/ ./routes/
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node", "server.js"]
