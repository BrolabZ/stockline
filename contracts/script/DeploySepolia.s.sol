// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {StocklinePool} from "../src/StocklinePool.sol";
import {StocklineLens} from "../src/StocklineLens.sol";
import {RevenueRouter} from "../src/RevenueRouter.sol";
import {MockB20, MockNavFeed, MockOnchainRegistry} from "../src/mocks/Mocks.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// Base Sepolia: mock B20 stocks (public faucet) + mock NAV feeds mirrored from the live Base mainnet feeds by the
/// keeper, real Sepolia USDC (so x402 works), session override enabled for the demo.
/// forge script script/DeploySepolia.s.sol --rpc-url base_sepolia --broadcast
contract DeploySepolia is Script {
    address constant SEPOLIA_USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;

    struct Spec {
        string name;
        string symbol;
        string feedDesc;
        int256 price; // live Base mainnet NAV at deploy time (8 dp)
        uint16 vol;
        address mainnetToken;
        address mainnetFeed;
    }

    function run() external {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address admin = vm.addr(pk);
        address keeper = vm.envOr("KEEPER_ADDRESS", admin);

        Spec[3] memory specs = [
            Spec("Alphabet Inc. (Stockline testnet mock)", "GOOGLc", "Coinbase GOOGL (mirror)", 268_09606591, 200, 0xb2000000000000000000002D0BA3164cc74f58B7, 0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2),
            Spec("NVIDIA Corporation (Stockline testnet mock)", "NVDAc", "Coinbase NVDA (mirror)", 126_48950712, 320, 0xb20000000000000000000078ee7ce2fE4908108C, 0x04689a41629776563E6822F76f2e57D148d28513),
            Spec("Tesla, Inc. (Stockline testnet mock)", "TSLAc", "Coinbase TSLA (mirror)", 347_03812499, 400, 0xb2000000000000000000001e800a7f5189430cD0, 0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4)
        ];

        vm.startBroadcast(pk);
        MockOnchainRegistry registry = new MockOnchainRegistry(admin);
        RevenueRouter impl = new RevenueRouter();
        StocklinePool pool = new StocklinePool(IERC20(SEPOLIA_USDC), admin, address(impl), true, 50e6, 5_000e6);
        StocklineLens lens = new StocklineLens();

        string memory json = "deployment";
        string memory assetsJson = "";
        for (uint256 i; i < specs.length; i++) {
            MockB20 token = new MockB20(specs[i].name, specs[i].symbol, admin, 2e8); // faucet: 2 shares/day
            MockNavFeed feed = new MockNavFeed(specs[i].feedDesc, specs[i].price, admin);
            feed.setUpdater(keeper, true);
            pool.listAsset(
                StocklinePool.Asset({
                    token: address(token),
                    feed: address(feed),
                    registry: address(registry),
                    baseLtvBps: 5000,
                    liqLtvBps: 7000,
                    dailyVolBps: specs[i].vol,
                    maxAgeOpen: 26 hours,
                    supplyCap: 1_000_000e8,
                    totalRaw: 0,
                    enabled: true
                })
            );
            token.mint(admin, 20e8);
            string memory key = specs[i].symbol;
            vm.serializeString(key, "symbol", specs[i].symbol);
            vm.serializeAddress(key, "token", address(token));
            vm.serializeAddress(key, "feed", address(feed));
            vm.serializeAddress(key, "mainnetToken", specs[i].mainnetToken);
            vm.serializeAddress(key, "mainnetFeed", specs[i].mainnetFeed);
            vm.serializeUint(key, "dailyVolBps", specs[i].vol);
            string memory one = vm.serializeUint(key, "assetId", i);
            assetsJson = vm.serializeString("assets", key, one);
        }
        vm.stopBroadcast();

        vm.serializeString(json, "network", "base-sepolia");
        vm.serializeUint(json, "chainId", block.chainid);
        vm.serializeUint(json, "deployBlock", block.number);
        vm.serializeAddress(json, "admin", admin);
        vm.serializeAddress(json, "usdc", SEPOLIA_USDC);
        vm.serializeAddress(json, "pool", address(pool));
        vm.serializeAddress(json, "lens", address(lens));
        vm.serializeAddress(json, "registry", address(registry));
        vm.serializeAddress(json, "routerImplementation", address(impl));
        string memory out = vm.serializeString(json, "assets", assetsJson);
        vm.writeJson(out, "../deployments/base-sepolia.json");
        console2.log("pool", address(pool));
        console2.log("lens", address(lens));
    }
}
