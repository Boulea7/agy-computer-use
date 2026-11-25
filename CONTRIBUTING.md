# 贡献指南

[English](docs/CONTRIBUTING_EN.md)

感谢你对 `agy-computer-use` 的关注！无论是提交 Bug、文档改进、测试补充还是新功能 PR，我们都非常欢迎。

---

## 开发环境要求

- macOS 14.0+（推荐 Apple Silicon `arm64`）
- Swift 5.10+ / Xcode Command Line Tools
- Node.js 20+ 与 npm

## 本地开发流程

```bash
git clone https://github.com/Boulea7/agy-computer-use.git
cd agy-computer-use
npm install
npm run build
npm run test:ts
```

提交 PR 前请确保：

1. **洁净室原则**：所有代码与文档均为原创或明确遵循 MIT 兼容开源协议，**严禁**复制闭源客户端代码、二进制或内部字符串。
2. **隐私与安全**：禁止提交任何绝对个人路径、Token、Cookie、私钥或本地配置文件；新增文件上传或浏览器控制能力必须补充安全边界测试。
3. **代码风格**：遵循根目录 `.editorconfig` 与项目 TypeScript 严格模式；避免重复逻辑，保持函数职责单一清晰。
4. **测试通过**：所有新增功能均需附带 `node:test` 单元测试或真实无头 Chrome 集成测试，确保 `npm run build`、`npm run test:ts` 与扩展语法检查全部通过。

## 提交规范

推荐使用 Conventional Commits 格式：

- `feat: ...` 新功能
- `fix: ...` 修复问题
- `docs: ...` 文档改进
- `test: ...` 测试补充
- `chore: ...` 构建与工程化维护
