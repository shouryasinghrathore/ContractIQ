if (process.versions.node.split('.')[0] !== '24') {
  console.error(
    `ContractIQ requires Node.js 24. Found ${process.version}. Run nvm use to select Node.js 24.`,
  );
  process.exitCode = 1;
}
