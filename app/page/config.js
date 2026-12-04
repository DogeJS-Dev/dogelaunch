/* DogeLaunch (/os/dogelaunch/): the network settings for this page.

   park: '' means "not open yet": the page then shows "Opening soon on the DogeOS testnet".
   To open it: deploy the Park once from this page's hidden setup screen (/os/dogelaunch/#setup) with a wallet that
   has some test DOGE, then paste the two lines it prints over the park and deployBlock lines below.

   chainId, rpc, explorer and faucet are DogeOS Chikyū Testnet's. logRange is the most blocks the page asks for in one
   eth_getLogs call (the public RPC allows 10,000). If you change rpc to another host, also add that host to the
   connect-src part of the Content-Security-Policy line in index.html, or the browser will block it. */
window.DOGELAUNCH_CONFIG = {
  chainId: 6281971,
  chainName: 'DogeOS Chikyū Testnet',
  rpc: 'https://rpc.testnet.dogeos.com/',
  explorer: 'https://dogeos-testnet.l2scan.co',
  faucet: 'https://faucet.testnet.dogeos.com',
  park: '',
  deployBlock: 0,
  logRange: 10000,
  // the network's data-fee oracle: lets the page show the full fee of a transaction, not just the gas part
  l1FeeOracle: '0x5300000000000000000000000000000000000002',
  // Coins to keep off this page (their token addresses). They still exist on the network; this page just does not list them.
  hidden: [],
  // Coins to show without their picture and description.
  noPicture: []
};
