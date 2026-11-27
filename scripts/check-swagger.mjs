import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { NestFactory, SerializedGraph } from '@nestjs/core';
import ts from 'typescript';
import { AppModule } from '../dist/app.module.js';
import { createApiDocument } from '../dist/swagger.js';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const base = git('merge-base', process.argv[2] ?? 'origin/main', 'HEAD').trim();
const printer = ts.createPrinter({ removeComments: true });

// Compare individual methods so editing one handler doesn't flag its neighbours.
function methodSignatures(files, read) {
  const signatures = new Map();
  for (const file of files) {
    if (!file.endsWith('.ts') || file.endsWith('.spec.ts')) continue;
    const source = ts.createSourceFile(
      file,
      read(file),
      ts.ScriptTarget.Latest,
      true,
    );
    const print = (node) =>
      printer.printNode(ts.EmitHint.Unspecified, node, source);
    for (const declaration of source.statements) {
      if (!ts.isClassDeclaration(declaration) || !declaration.name) continue;
      const decorators = (ts.getDecorators(declaration) ?? [])
        .map(print)
        .join('\n');
      for (const method of declaration.members.filter(ts.isMethodDeclaration)) {
        const key = `${declaration.name.text}.${method.name.getText(source)}`;
        signatures.set(key, decorators + '\n' + print(method));
      }
    }
  }
  return signatures;
}

const previous = methodSignatures(
  git('ls-tree', '-rz', '--name-only', base, '--', 'src').split('\0'),
  (file) => git('show', `${base}:${file}`),
);
const current = methodSignatures(ts.sys.readDirectory('src', ['.ts']), (file) =>
  readFileSync(file, 'utf8'),
);
const app = await NestFactory.create(AppModule, {
  snapshot: true,
  logger: false,
});
try {
  await app.init();
  const { paths } = createApiDocument(app);
  const { entrypoints } = app.get(SerializedGraph).toJSON();
  for (const route of Object.values(entrypoints).flat()) {
    if (route.type !== 'http-endpoint') continue;
    const key = `${route.className}.${route.methodName}`;
    const { requestMethod, path } = route.metadata;
    if (current.has(key) && current.get(key) === previous.get(key)) continue;
    const openApiPath = path.replace(/:(\w+)/g, '{$1}');
    const methods =
      requestMethod === 'ALL'
        ? [
            'get',
            'post',
            'put',
            'delete',
            'patch',
            'options',
            'head',
            'search',
            'query',
          ]
        : [requestMethod.toLowerCase()];
    for (const method of methods) {
      const operation = paths[openApiPath]?.[method];
      const success = Object.entries(operation?.responses ?? {}).some(
        ([status, response]) =>
          /^2(\d\d|XX)$/.test(status) && response.description?.trim(),
      );
      const label = `${method.toUpperCase()} ${path}`;
      if (!operation?.summary?.trim() || !success) {
        console.error(
          `Missing Swagger summary or success response: ${label} (${key})`,
        );
        process.exitCode = 1;
      } else {
        console.log(`Swagger OK: ${label}`);
      }
    }
  }
} finally {
  await app.close();
}
