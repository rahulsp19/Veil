import express from "express"
import { configuredApi } from "./api.mjs"

const app = express()
app.disable("x-powered-by")
app.use((req, res, next) => {
  if (!["localhost", "127.0.0.1"].includes(req.hostname))
    return res.sendStatus(403)
  next()
})
app.use("/api", configuredApi())

const port = Number(process.env.PORT || 4318)
app.listen(port, "127.0.0.1", () =>
  console.log("Veil API is running at http://127.0.0.1:" + port)
)
