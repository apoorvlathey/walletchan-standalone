// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// Deliberately permissionless LOCAL fixtures. No production token implementation.
interface Receiver {
    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external returns (bytes4);
    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata) external returns (bytes4);
    function onERC721Received(address, address, uint256, bytes calldata) external returns (bytes4);
}

contract Fixture1155 {
    mapping(address => mapping(uint256 => int256)) private delta;
    event TransferSingle(address indexed operator, address indexed from, address indexed to, uint256 id, uint256 value);
    event TransferBatch(address indexed operator, address indexed from, address indexed to, uint256[] ids, uint256[] values);
    function name() external pure returns (string memory) { return "Fixture1155"; }
    function symbol() external pure returns (string memory) { return "F1155"; }
    function supportsInterface(bytes4 id) external pure returns (bool) { return id == 0xd9b67a26 || id == 0x01ffc9a7; }
    function uri(uint256) external pure returns (string memory) { return 'data:application/json,{"name":"Fixture NFT"}'; }
    function balanceOf(address owner, uint256 id) external view returns (uint256) { return uint256(100 + delta[owner][id]); }
    function safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes calldata data) external {
        delta[from][id] -= int256(amount); delta[to][id] += int256(amount);
        emit TransferSingle(msg.sender, from, to, id, amount);
        if (to.code.length > 0) require(Receiver(to).onERC1155Received(msg.sender, from, id, amount, data) == 0xf23a6e61);
    }
    function safeBatchTransferFrom(address from, address to, uint256[] calldata ids, uint256[] calldata amounts, bytes calldata data) external {
        require(ids.length == amounts.length);
        for (uint256 i; i < ids.length; i++) { delta[from][ids[i]] -= int256(amounts[i]); delta[to][ids[i]] += int256(amounts[i]); }
        emit TransferBatch(msg.sender, from, to, ids, amounts);
        if (to.code.length > 0) require(Receiver(to).onERC1155BatchReceived(msg.sender, from, ids, amounts, data) == 0xbc197c81);
    }
}

contract Fixture20 {
    mapping(address => int256) private delta;
    event Transfer(address indexed from, address indexed to, uint256 amount);
    function name() external pure returns (string memory) { return "Fixture20"; }
    function symbol() external pure returns (string memory) { return "F20"; }
    function decimals() external pure returns (uint8) { return 18; }
    function balanceOf(address owner) external view returns (uint256) { return uint256(int256(1000 ether) + delta[owner]); }
    function transfer(address to, uint256 amount) external returns (bool) {
        delta[msg.sender] -= int256(amount); delta[to] += int256(amount);
        emit Transfer(msg.sender, to, amount); return true;
    }
}

contract Fixture721 {
    mapping(address => int256) private delta;
    event Transfer(address indexed from, address indexed to, uint256 indexed id);
    function name() external pure returns (string memory) { return "Fixture721"; }
    function symbol() external pure returns (string memory) { return "F721"; }
    function supportsInterface(bytes4 id) external pure returns (bool) { return id == 0x80ac58cd || id == 0x01ffc9a7; }
    function balanceOf(address owner) external view returns (uint256) { return uint256(10 + delta[owner]); }
    function tokenURI(uint256) external pure returns (string memory) { return 'data:application/json,{"name":"Fixture721 NFT"}'; }
    function safeTransferFrom(address from, address to, uint256 id) external {
        delta[from] -= 1; delta[to] += 1; emit Transfer(from, to, id);
        if (to.code.length > 0) require(Receiver(to).onERC721Received(msg.sender, from, id, "") == 0x150b7a02);
    }
}

contract FixtureRouter {
    function nested(address token, address peer) external {
        Fixture1155(token).safeTransferFrom(msg.sender, peer, 7, 3, "");
    }
    function roundTrip(address token, address peer) external {
        Fixture1155(token).safeTransferFrom(peer, msg.sender, 7, 5, "");
        Fixture1155(token).safeTransferFrom(msg.sender, peer, 7, 5, "");
    }
    function caught(address token, address peer) external {
        try this.failAfterTransfer(token, msg.sender, peer) {} catch {}
        Fixture1155(token).safeTransferFrom(msg.sender, peer, 9, 2, "");
    }
    function failAfterTransfer(address token, address owner, address peer) external {
        Fixture1155(token).safeTransferFrom(owner, peer, 7, 3, "");
        revert("fixture rollback");
    }
}

contract FixtureMulticall {
    struct Call { address target; bool allowFailure; bytes callData; }
    struct Result { bool success; bytes returnData; }
    function aggregate3(Call[] calldata calls) external payable returns (Result[] memory results) {
        results = new Result[](calls.length);
        for (uint256 i; i < calls.length; i++) {
            (results[i].success, results[i].returnData) = calls[i].target.call(calls[i].callData);
            require(results[i].success || calls[i].allowFailure);
        }
    }
}
